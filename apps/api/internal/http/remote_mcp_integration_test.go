package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/broyrera/visual-workspace/apps/api/internal/agent"
	"github.com/broyrera/visual-workspace/apps/api/internal/auth"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	"github.com/broyrera/visual-workspace/apps/api/internal/remotemcp"
	"github.com/broyrera/visual-workspace/apps/api/internal/user"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type bearerTransport struct {
	token string
}

func (b bearerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	r := req.Clone(req.Context())
	r.Header.Set("Authorization", "Bearer "+b.token)
	return http.DefaultTransport.RoundTrip(r)
}

type pausedPatchEngine struct {
	client *engine.Client
	ready  chan struct{}
	resume chan struct{}
}

func (p pausedPatchEngine) Call(ctx context.Context, req engine.Request) (json.RawMessage, error) {
	result, err := p.client.Call(ctx, req)
	if req.Operation == "evaluate_patch" && err == nil {
		select {
		case p.ready <- struct{}{}:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		select {
		case <-p.resume:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return result, err
}

func TestRemoteMCPAuthorizationAndCommit(t *testing.T) {
	ctx, pool := integrationPostgres(t)
	worker := engine.Start(ctx, engine.Config{Command: "node", Args: []string{"--experimental-strip-types", "../../../engine-worker/src/main.ts"}})
	defer worker.Close()
	authService, err := auth.New(pool)
	if err != nil {
		t.Fatal(err)
	}
	agents := agent.Service{Pool: pool}
	workspaces := workspace.Service{Pool: pool}
	documents := document.Service{Pool: pool, Engine: worker}
	newRouter := func(d document.Service) http.Handler {
		return Router(worker.Ready, Options{
			Auth: authService, Workspaces: workspaces, Documents: d, Origin: testOrigin, Agents: &agents,
			RemoteMCP: remotemcp.Handler(agents, workspaces, d, testOrigin),
		})
	}
	router := newRouter(documents)
	server := httptest.NewServer(router)
	defer server.Close()
	api := func(method, path string, cookie *http.Cookie, value any) apiReply {
		return request(router, method, path, cookie, value, testOrigin)
	}
	register := func(email string) (user.User, *http.Cookie) {
		reply := status(t, api("POST", "/auth/register", nil, map[string]string{
			"displayName": email, "email": email, "password": "test-password-1234",
		}), 201)
		return decodeData[user.User](t, reply), reply.Result().Cookies()[0]
	}
	owner, ownerCookie := register("agent-owner@example.test")
	member, memberCookie := register("agent-editor@example.test")
	room := decodeData[workspace.Workspace](t, status(t, api("POST", "/workspaces", ownerCookie, map[string]string{"name": "Agent scope"}), 201))
	workspacePath := "/workspaces/" + room.ID.String()
	personal := decodeData[[]workspace.Workspace](t, status(t, api("GET", "/workspaces", ownerCookie, nil), 200))[0]
	otherDoc := decodeData[document.Document](t, status(t, api("POST", "/workspaces/"+personal.ID.String()+"/documents", ownerCookie, map[string]string{"title": "Outside scope"}), 201))

	type issued struct {
		Credential agent.Credential `json:"credential"`
		Token      string           `json:"token"`
	}
	issue := func(cookie *http.Cookie, args map[string]any) issued {
		args["displayName"] = "Test assistant"
		return decodeData[issued](t, status(t, api("POST", workspacePath+"/agent-credentials", cookie, args), 201))
	}
	write := issue(ownerCookie, map[string]any{"scope": "workspace", "permission": "write"})
	var hashLength int
	if err := pool.QueryRow(ctx, "SELECT octet_length(token_hash) FROM agent_credentials WHERE id=$1", write.Credential.ID).Scan(&hashLength); err != nil || hashLength != 32 {
		t.Fatalf("credential digest length %d: %v", hashLength, err)
	}
	list := status(t, api("GET", workspacePath+"/agent-credentials", ownerCookie, nil), 200)
	if strings.Contains(string(list.Data), write.Token) || strings.Contains(string(list.Data), "tokenHash") {
		t.Fatal("credential listing disclosed a secret")
	}

	for _, tc := range []struct {
		origin, token, contentType string
		code                       int
	}{
		{"", "", "application/json", 401},
		{"http://different.test", write.Token, "application/json", 403},
		{"", write.Token, "text/plain", 415},
	} {
		r := httptest.NewRequest("POST", server.URL+"/mcp", strings.NewReader("{}"))
		r.Header.Set("Content-Type", tc.contentType)
		r.AddCookie(ownerCookie)
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		if tc.token != "" {
			r.Header.Set("Authorization", "Bearer "+tc.token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != tc.code {
			t.Fatalf("transport security status %d, want %d", w.Code, tc.code)
		}
	}
	connect := func(endpoint string, token string) *mcp.ClientSession {
		t.Helper()
		client := mcp.NewClient(&mcp.Implementation{Name: "integration-client", Version: "1"}, nil)
		session, err := client.Connect(ctx, &mcp.StreamableClientTransport{
			Endpoint: endpoint + "/mcp", HTTPClient: &http.Client{Transport: bearerTransport{token},
				CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
			DisableStandaloneSSE: true, MaxRetries: -1,
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		if version := session.InitializeResult().ProtocolVersion; version != "2026-07-28" {
			t.Fatalf("unexpected negotiated MCP protocol %q", version)
		}
		t.Cleanup(func() { _ = session.Close() })
		return session
	}
	call := func(session *mcp.ClientSession, tool string, args map[string]any, wantCode string) json.RawMessage {
		t.Helper()
		r, err := session.CallTool(ctx, &mcp.CallToolParams{Name: tool, Arguments: args})
		if err != nil {
			t.Fatal(err)
		}
		content, err := json.Marshal(r.StructuredContent)
		if r.IsError != (wantCode != "") {
			t.Fatalf("%s unexpected result: %s", tool, content)
		}
		if err != nil {
			t.Fatal(err)
		}
		if wantCode != "" {
			var errorData struct{ Code string }
			if err := json.Unmarshal(content, &errorData); err != nil || errorData.Code != wantCode {
				t.Fatalf("%s error %s, want %s", tool, content, wantCode)
			}
		}
		return content
	}
	parseDoc := func(data json.RawMessage) document.Document {
		t.Helper()
		var wrapped struct{ Document document.Document }
		if err := json.Unmarshal(data, &wrapped); err != nil || !wrapped.Document.ID.Valid {
			t.Fatalf("document result: %s (%v)", data, err)
		}
		return wrapped.Document
	}
	writer := connect(server.URL, write.Token)
	toolList, err := writer.ListTools(ctx, nil)
	if err != nil || len(toolList.Tools) != 13 {
		t.Fatalf("MCP tool discovery: %v %v", toolList, err)
	}
	capabilities := call(writer, "get_canvas_capabilities", nil, "")
	if !strings.Contains(string(capabilities), `"connector.routing"`) || !strings.Contains(string(capabilities), `"port.upsert"`) {
		t.Fatalf("connector routing capability missing: %s", capabilities)
	}
	createArgs := map[string]any{"workspaceId": room.ID.String(), "title": "Created without a browser", "clientMutationId": "create-1"}
	firstCreate := parseDoc(call(writer, "create_document", createArgs, ""))
	repeatedCreate := parseDoc(call(writer, "create_document", createArgs, ""))
	if firstCreate.ID != repeatedCreate.ID || firstCreate.Revision != "0" {
		t.Fatal("create retry did not retain the original identity and revision")
	}
	drawing := parseDoc(call(writer, "create_document", map[string]any{
		"workspaceId": room.ID.String(), "title": "Headless layout", "clientMutationId": "create-layout",
	}, ""))
	exchange := map[string]any{
		"format": "visual-workspace", "version": 3,
		"entities": []any{
			map[string]any{"kind": "mindmap", "id": "left", "title": "Left", "position": map[string]int{"x": 200, "y": 200}},
			map[string]any{"kind": "mindmap", "id": "right", "title": "Right", "position": map[string]int{"x": 900, "y": 900}},
		},
	}
	importArgs := map[string]any{"documentId": drawing.ID.String(), "expectedRevision": "0", "clientMutationId": "append", "exchange": exchange}
	imported := parseDoc(call(writer, "import_diagram", importArgs, ""))
	if imported.Revision != "1" {
		t.Fatalf("append did not advance revision: %s", imported.Revision)
	}
	laidOut := parseDoc(call(writer, "layout_canvas", map[string]any{
		"documentId": drawing.ID.String(), "expectedRevision": "1", "clientMutationId": "layout",
		"layout": map[string]any{"algorithm": "composition", "scope": "all", "mode": "grid"},
	}, ""))
	if laidOut.Revision != "2" {
		t.Fatalf("layout did not advance revision: %s", laidOut.Revision)
	}
	state := call(writer, "get_canvas_state", map[string]any{"documentId": drawing.ID.String()}, "")
	if !strings.Contains(string(state), `"title":"Left"`) || !strings.Contains(string(state), `"revision":"2"`) {
		t.Fatalf("canonical layout state missing nodes or revision: %s", state)
	}
	importArgs["expectedRevision"], importArgs["clientMutationId"], importArgs["mode"] = "2", "replace", "replace"
	call(writer, "import_diagram", importArgs, "confirmation_required")
	read := issue(ownerCookie, map[string]any{"documentId": firstCreate.ID.String(), "permission": "read"})
	reader := connect(server.URL, read.Token)
	call(reader, "get_document", map[string]any{"documentId": firstCreate.ID.String()}, "")
	call(reader, "get_document", map[string]any{"documentId": drawing.ID.String()}, "access_denied")
	call(reader, "get_canvas_context", map[string]any{"documentId": firstCreate.ID.String()}, "")
	call(reader, "check_canvas", map[string]any{"documentId": firstCreate.ID.String()}, "")
	call(writer, "get_document", map[string]any{"documentId": otherDoc.ID.String()}, "access_denied")
	call(writer, "list_documents", map[string]any{"workspaceId": personal.ID.String()}, "access_denied")

	patch := func(doc document.Document, mutationID, title string) map[string]any {
		return map[string]any{
			"documentId": doc.ID.String(), "expectedRevision": doc.Revision, "clientMutationId": mutationID,
			"patch": map[string]any{
				"format": "visual-workspace-patch", "version": 2, "documentId": doc.ID.String(), "baseFingerprint": doc.Fingerprint,
				"baseMetadata": map[string]any{"title": doc.Metadata.Title},
				"operations":   []any{map[string]any{"op": "document.rename", "title": title}},
			},
		}
	}
	routePatch := patch(laidOut, "route-1", "")
	routePatch["patch"].(map[string]any)["operations"] = []any{
		map[string]any{"op": "port.upsert", "entityId": "left", "port": map[string]any{
			"id": "request", "name": "Request", "direction": "output",
			"position": map[string]any{"mode": "perimeter", "edge": "right", "offset": 0.5},
		}},
		map[string]any{"op": "connector.create", "id": "route-test",
			"start": map[string]any{"kind": "entity", "entityId": "left", "anchor": map[string]any{"mode": "port", "portId": "request"}},
			"end":   map[string]any{"kind": "entity", "entityId": "right"}},
		map[string]any{"op": "connector.routing", "id": "route-test", "routing": "manual-orthogonal",
			"route": map[string]any{
				"sourceCenter": map[string]int{"x": 50, "y": 50},
				"targetCenter": map[string]int{"x": 450, "y": 50},
				"vertices":     []map[string]int{{"x": 50, "y": 50}, {"x": 50, "y": -65}, {"x": 450, "y": -65}, {"x": 450, "y": 50}},
			}},
	}
	call(writer, "preview_canvas_patch", routePatch, "")
	routed := parseDoc(call(writer, "apply_canvas_patch", routePatch, ""))
	if routed.Revision != "3" || parseDoc(call(writer, "apply_canvas_patch", routePatch, "")).Revision != "3" {
		t.Fatal("routing batch and retry must commit exactly one revision")
	}
	contextResult := call(writer, "get_canvas_context", map[string]any{"documentId": routed.ID.String()}, "")
	if !strings.Contains(string(contextResult), `"manual-orthogonal"`) ||
		!strings.Contains(string(contextResult), `"vertices"`) || !strings.Contains(string(contextResult), `"source":"left"`) ||
		!strings.Contains(string(contextResult), `"sourceAnchor":{"mode":"port","portId":"request"}`) ||
		!strings.Contains(string(contextResult), `"ports"`) {
		t.Fatalf("routing or attachment missing from hosted context: %s", contextResult)
	}
	reset := patch(laidOut, "reset-route", "")
	reset["patch"].(map[string]any)["operations"] = []any{
		map[string]any{"op": "port.delete", "entityId": "left", "portId": "request", "replacement": map[string]any{"mode": "auto"}},
		map[string]any{"op": "connector.routing", "id": "route-test", "routing": "orthogonal"},
	}
	call(writer, "apply_canvas_patch", reset, "revision_conflict")
	reset["expectedRevision"] = routed.Revision
	reset["patch"].(map[string]any)["baseFingerprint"] = routed.Fingerprint
	if doc := parseDoc(call(writer, "apply_canvas_patch", reset, "")); doc.Revision != "4" {
		t.Fatalf("route reset has revision %s", doc.Revision)
	}

	firstPatch := patch(firstCreate, "same-id", "Agent edit")
	call(reader, "apply_canvas_patch", firstPatch, "access_denied")
	call(writer, "preview_canvas_patch", firstPatch, "")
	if doc, _ := documents.Read(ctx, firstCreate.ID, owner.ID); doc.Revision != "0" {
		t.Fatal("preview persisted a document change")
	}
	updated := parseDoc(call(writer, "apply_canvas_patch", firstPatch, ""))
	if updated.Revision != "1" || updated.Metadata.Title != "Agent edit" {
		t.Fatalf("headless edit returned %+v", updated)
	}
	replayed := parseDoc(call(writer, "apply_canvas_patch", firstPatch, ""))
	if replayed.Revision != "1" {
		t.Fatal("retry incremented the revision")
	}
	call(writer, "apply_canvas_patch", patch(firstCreate, "stale", "Stale edit"), "revision_conflict")
	var attributed bool
	err = pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM document_mutations
         WHERE document_id=$1 AND agent_credential_id=$2 AND actor_id=$3 AND committed_revision=1)`,
		updated.ID, write.Credential.ID, owner.ID).Scan(&attributed)
	if err != nil || !attributed {
		t.Fatalf("agent attribution missing: %v", err)
	}
	browser := status(t, api("PATCH", "/documents/"+updated.ID.String(), ownerCookie, document.Mutation{
		ClientMutationID: "same-id", ExpectedRevision: "1", Title: "Browser edit using same mutation ID",
	}), 200)
	base := decodeData[document.MutationResult](t, browser).Document

	invite, token, err := workspaces.Invite(ctx, room.ID, owner.ID, "viewer", member.Email, 1)
	if err != nil || !invite.ID.Valid {
		t.Fatal(err)
	}
	status(t, api("POST", "/invitations/accept", memberCookie, map[string]string{"token": token}), 200)
	status(t, api("POST", workspacePath+"/agent-credentials", memberCookie,
		map[string]any{"displayName": "Not an editor", "permission": "write", "documentId": base.ID.String()}), 403)
	status(t, api("PATCH", workspacePath+"/members/"+member.ID.String(), ownerCookie, map[string]string{"role": "editor"}), 200)
	memberToken := issue(memberCookie, map[string]any{"documentId": base.ID.String(), "permission": "write"})
	blockedWrite := func(token string, revoke func(), want string) {
		t.Helper()
		pause := pausedPatchEngine{worker, make(chan struct{}, 1), make(chan struct{})}
		d := documents
		d.Engine = pause
		gatedServer := httptest.NewServer(newRouter(d))
		defer gatedServer.Close()
		client := connect(gatedServer.URL, token)
		done := make(chan error, 1)
		go func() {
			response, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "apply_canvas_patch", Arguments: patch(base, "race", "Must not save")})
			if err != nil {
				done <- err
				return
			}
			data, _ := json.Marshal(response.StructuredContent)
			var failure struct{ Code string }
			_ = json.Unmarshal(data, &failure)
			if !response.IsError || failure.Code != want {
				done <- errors.New("unexpected race outcome: " + string(data))
				return
			}
			done <- nil
		}()
		select {
		case <-pause.ready:
		case <-time.After(7 * time.Second):
			t.Fatal("patch did not evaluate")
		}
		revoke()
		close(pause.resume)
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		durablySaved, err := documents.Read(ctx, base.ID, owner.ID)
		if err != nil || durablySaved.Revision != base.Revision || durablySaved.Fingerprint != base.Fingerprint {
			t.Fatalf("revoked agent partially saved: %v", err)
		}
	}
	blockedWrite(write.Token, func() {
		status(t, api("DELETE", "/agent-credentials/"+write.Credential.ID.String(), ownerCookie, nil), 200)
	}, "invalid_credential")
	blockedWrite(memberToken.Token, func() {
		status(t, api("DELETE", workspacePath+"/members/"+member.ID.String(), ownerCookie, nil), 200)
	}, "access_denied")
}
