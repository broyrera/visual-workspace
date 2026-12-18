package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/broyrera/visual-workspace/apps/api/internal/auth"
	"github.com/broyrera/visual-workspace/apps/api/internal/collaboration"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	"github.com/broyrera/visual-workspace/apps/api/internal/user"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type collaborationEvent struct {
	Type       string `json:"type"`
	Code       string `json:"code"`
	Revision   string `json:"revision"`
	Role       string `json:"role"`
	ActorID    string `json:"actorId"`
	MutationID string `json:"mutationId"`
}

func TestSharingAndCollaborationPostgres(t *testing.T) {
	ctx, pool := integrationPostgres(t)
	live, cancel := context.WithCancel(ctx)
	defer cancel()
	worker := engine.Start(live, engine.Config{Command: "node", Args: []string{"--experimental-strip-types", "../../../engine-worker/src/main.ts"}})
	defer worker.Close()
	authentication, err := auth.New(pool)
	if err != nil {
		t.Fatal(err)
	}
	hub := collaboration.New(live, pool, testOrigin)
	authentication.SessionRevoked = hub.SessionRevoked
	opts := Options{Auth: authentication, Origin: testOrigin, Workspaces: workspace.Service{Pool: pool, AccessChanged: hub.WorkspaceChanged},
		Documents: document.Service{Pool: pool, Engine: worker, Committed: hub.Publish}, Collaboration: hub}
	router := Router(worker.Ready, opts)
	httpServer := httptest.NewServer(router)
	defer httpServer.Close()
	wsURL := "ws" + strings.TrimPrefix(httpServer.URL, "http") + "/api/v1/collaboration"
	req := func(method, path string, cookie *http.Cookie, body any) apiReply {
		return request(router, method, path, cookie, body, testOrigin)
	}
	register := func(email string) (user.User, *http.Cookie) {
		r := status(t, req("POST", "/auth/register", nil, map[string]string{"email": email, "displayName": email, "password": "test-password-1234"}), 201)
		return decodeData[user.User](t, r), r.Result().Cookies()[0]
	}
	owner, aCookie := register("owner-sharing@example.test")
	member, bCookie := register("member-sharing@example.test")
	_, cCookie := register("other-sharing@example.test")

	own := decodeData[[]workspace.Workspace](t, status(t, req("GET", "/workspaces", aCookie, nil), 200))[0]
	status(t, req("POST", "/workspaces/"+own.ID.String()+"/invitations", aCookie, map[string]string{"role": "editor"}), 403)
	room := decodeData[workspace.Workspace](t, status(t, req("POST", "/workspaces", aCookie, map[string]string{"name": "Sharing"}), 201))
	ws := "/workspaces/" + room.ID.String()
	type inviteResult struct {
		Invitation workspace.Invitation `json:"invitation"`
		Token      string               `json:"token"`
	}
	invite := func(role, email string) inviteResult {
		return decodeData[inviteResult](t, status(t, req("POST", ws+"/invitations", aCookie, map[string]string{"role": role, "email": email}), 201))
	}
	accept := func(cookie *http.Cookie, token string) apiReply {
		return req("POST", "/invitations/accept", cookie, map[string]string{"token": token})
	}
	issued := invite("viewer", member.Email)
	var hashBytes int
	if err := pool.QueryRow(ctx, "SELECT octet_length(token_hash) FROM workspace_invitations WHERE id=$1", issued.Invitation.ID).Scan(&hashBytes); err != nil || hashBytes != 32 {
		t.Fatalf("token hash storage: %d %v", hashBytes, err)
	}
	status(t, accept(cCookie, issued.Token), 403)
	status(t, accept(bCookie, issued.Token), 200)
	status(t, accept(bCookie, issued.Token), 200)
	higher := invite("editor", "")
	joined := decodeData[workspace.Workspace](t, status(t, accept(bCookie, higher.Token), 200))
	if joined.Role != "viewer" || !joined.Shared {
		t.Fatalf("existing role changed: %+v", joined)
	}
	status(t, req("DELETE", ws+"/invitations/"+higher.Invitation.ID.String(), aCookie, nil), 200)
	status(t, accept(cCookie, higher.Token), 410)
	expired := invite("viewer", "")
	if _, err := pool.Exec(ctx, "UPDATE workspace_invitations SET created_at=now()-interval '2 hours', expires_at=now()-interval '1 hour' WHERE id=$1", expired.Invitation.ID); err != nil {
		t.Fatal(err)
	}
	status(t, accept(cCookie, expired.Token), 410)
	status(t, req("PATCH", ws+"/members/"+member.ID.String(), bCookie, map[string]string{"role": "editor"}), 403)
	status(t, req("DELETE", ws+"/members/"+owner.ID.String(), aCookie, nil), 403)
	status(t, req("PATCH", ws+"/members/"+owner.ID.String(), aCookie, map[string]string{"role": "viewer"}), 403)

	doc := decodeData[document.Document](t, status(t, req("POST", ws+"/documents", aCookie, map[string]string{"title": "Live board"}), 201))
	docPath := "/documents/" + doc.ID.String()
	dial := func(origin string, cookie *http.Cookie) (*websocket.Conn, *http.Response, error) {
		headers := http.Header{"Origin": {origin}}
		if cookie != nil {
			headers.Set("Cookie", cookie.Name+"="+cookie.Value)
		}
		return websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: headers})
	}
	for _, tc := range []struct {
		origin string
		cookie *http.Cookie
		code   int
	}{
		{"http://other.test", aCookie, 403}, {"", aCookie, 403}, {testOrigin, nil, 401},
	} {
		conn, reply, err := dial(tc.origin, tc.cookie)
		if conn != nil {
			_ = conn.CloseNow()
		}
		if err == nil || reply == nil || reply.StatusCode != tc.code {
			t.Fatalf("unexpected handshake: %v %v", reply, err)
		}
	}
	open := func(cookie *http.Cookie) *websocket.Conn {
		conn, _, err := dial(testOrigin, cookie)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.CloseNow() })
		return conn
	}
	send := func(conn *websocket.Conn, kind string) {
		t.Helper()
		if err := wsjson.Write(ctx, conn, map[string]any{"version": 1, "type": kind, "documentId": doc.ID.String()}); err != nil {
			t.Fatal(err)
		}
	}
	read := func(conn *websocket.Conn, want string) collaborationEvent {
		t.Helper()
		deadline, stop := context.WithTimeout(ctx, 3*time.Second)
		defer stop()
		var event collaborationEvent
		if err := wsjson.Read(deadline, conn, &event); err != nil {
			t.Fatal(err)
		}
		if event.Type != want {
			t.Fatalf("event %+v, want %s", event, want)
		}
		return event
	}
	stranger := open(cCookie)
	send(stranger, "subscribe")
	read(stranger, "access.revoked")

	b := open(bCookie)
	send(b, "subscribe")
	if read(b, "subscribed").Role != "viewer" {
		t.Fatal("viewer subscription role")
	}
	read(b, "presence.snapshot")
	status(t, req("PATCH", ws+"/members/"+member.ID.String(), aCookie, map[string]string{"role": "editor"}), 200)
	if read(b, "subscribed").Role != "editor" {
		t.Fatal("promotion was not reflected live")
	}

	rename := document.Mutation{ClientMutationID: "test-edit", ExpectedRevision: "0", Title: "Changed"}
	status(t, req("PATCH", docPath, aCookie, rename), 200)
	commit := read(b, "document.committed")
	if commit.Revision != "1" || commit.MutationID != rename.ClientMutationID || commit.ActorID != owner.ID.String() {
		t.Fatalf("wrong commit notification %+v", commit)
	}
	status(t, req("PATCH", docPath, aCookie, rename), 200)
	status(t, req("PATCH", docPath, aCookie, document.Mutation{ClientMutationID: "test-noop", ExpectedRevision: "1", Title: "Changed"}), 200)
	status(t, req("PATCH", docPath, bCookie, document.Mutation{ClientMutationID: "test-stale", ExpectedRevision: "0", Title: "Stale"}), 409)
	send(b, "ping")
	read(b, "pong") // A retry, validated no-op and stale candidate generate no commit event.

	route := document.Mutation{ClientMutationID: "route-edit", ExpectedRevision: "1", Commands: []byte(`[
	  {"type":"createConnector","id":"shared-route","start":{"kind":"free","point":{"x":10,"y":10}},"end":{"kind":"free","point":{"x":300,"y":10}}},
	  {"type":"setConnectorRouting","id":"shared-route","routing":"manual-orthogonal","route":{
	    "sourceCenter":{"x":10,"y":10},"targetCenter":{"x":300,"y":10},"vertices":[{"x":10,"y":10},{"x":10,"y":-30},{"x":300,"y":-30},{"x":300,"y":10}]
	  }}
	]`)}
	status(t, req("POST", docPath+"/mutations", aCookie, route), 200)
	if event := read(b, "document.committed"); event.Revision != "2" || event.MutationID != "route-edit" {
		t.Fatalf("routing commit notification: %+v", event)
	}

	status(t, req("POST", "/auth/logout", bCookie, nil), 200)
	if e := read(b, "access.revoked"); e.Code != "session_expired" {
		t.Fatalf("wrong logout event %+v", e)
	}
	if err := b.Close(websocket.StatusNormalClosure, ""); err != nil && websocket.CloseStatus(err) != websocket.StatusPolicyViolation {
		t.Logf("peer closed after logout: %v", err)
	}

	a := open(aCookie)
	send(a, "subscribe")
	read(a, "subscribed")
	read(a, "presence.snapshot")
	status(t, req("DELETE", ws, aCookie, map[string]string{"confirmation": "Sharing"}), 200)
	read(a, "access.revoked")
	status(t, req("GET", docPath, aCookie, nil), 404)
}
