package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	schema "github.com/broyrera/visual-workspace/apps/api/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/auth"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	"github.com/broyrera/visual-workspace/apps/api/internal/user"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
)

const testOrigin = "http://127.0.0.1:8080"

type apiReply struct {
	*httptest.ResponseRecorder
	Data  json.RawMessage `json:"data"`
	Error struct {
		Code string `json:"code"`
	} `json:"error"`
}

func request(router http.Handler, method, path string, cookie *http.Cookie, body any, origin string) apiReply {
	var input []byte
	if body != nil {
		input, _ = json.Marshal(body)
	}
	r := httptest.NewRequest(method, "/api/v1"+path, bytes.NewReader(input))
	if body != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	result := apiReply{ResponseRecorder: httptest.NewRecorder()}
	router.ServeHTTP(result.ResponseRecorder, r)
	_ = json.Unmarshal(result.Body.Bytes(), &result)
	return result
}

func status(t *testing.T, reply apiReply, want int) apiReply {
	t.Helper()
	if reply.Code != want {
		t.Fatalf("status %d, want %d: %s", reply.Code, want, reply.Body.String())
	}
	return reply
}

func decodeData[T any](t *testing.T, reply apiReply) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(reply.Data, &out); err != nil {
		t.Fatalf("decode data: %v (%s)", err, reply.Body.String())
	}
	return out
}

type pausedEngine struct {
	client *engine.Client
	ready  chan struct{}
	resume chan struct{}
}

func (e pausedEngine) Call(ctx context.Context, request engine.Request) (json.RawMessage, error) {
	result, err := e.client.Call(ctx, request)
	if request.Operation == "evaluate_commands" && err == nil {
		e.ready <- struct{}{}
		<-e.resume
	}
	return result, err
}

func TestHostedPostgresIntegrity(t *testing.T) {
	url := os.Getenv("VISUAL_WORKSPACE_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("VISUAL_WORKSPACE_TEST_DATABASE_URL is required for PostgreSQL integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	admin, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	isolated := "hosted_test_" + strings.ReplaceAll(database.NewUUID().String(), "-", "")
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+isolated); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = admin.Exec(context.Background(), "DROP SCHEMA "+isolated+" CASCADE") }()
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["search_path"] = isolated
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	db := stdlib.OpenDBFromPool(pool)
	defer db.Close()
	if database.Ready(ctx, pool) {
		t.Fatal("empty schema reported ready")
	}
	if err := schema.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	if !database.Ready(ctx, pool) {
		t.Fatal("migrated schema reported unavailable")
	}

	worker := engine.Start(ctx, engine.Config{Command: "node", Args: []string{"--experimental-strip-types", "../../../engine-worker/src/main.ts"}})
	defer worker.Close()
	for !worker.Ready() {
		select {
		case <-ctx.Done():
			t.Fatal("worker did not become ready")
		case <-time.After(20 * time.Millisecond):
		}
	}
	authentication, err := auth.New(pool)
	if err != nil {
		t.Fatal(err)
	}
	options := Options{Auth: authentication, Workspaces: workspace.Service{Pool: pool},
		Documents: document.Service{Pool: pool, Engine: worker}, Origin: testOrigin, SecureCookies: true}
	router := Router(worker.Ready, options)
	req := func(method, path string, cookie *http.Cookie, body any) apiReply {
		return request(router, method, path, cookie, body, testOrigin)
	}
	pass := "correct-horse-example"
	register := func(email string) (user.User, *http.Cookie) {
		reply := status(t, req("POST", "/auth/register", nil, map[string]string{
			"email": email, "password": pass, "displayName": "Workspace user",
		}), 201)
		return decodeData[user.User](t, reply), reply.Result().Cookies()[0]
	}
	status(t, request(router, "POST", "/auth/register", nil, map[string]string{}, "http://other.test"), 403)
	owner, cookie := register("Owner@example.test")
	viewer, viewerCookie := register("viewer@example.test")
	stranger, strangerCookie := register("stranger@example.test")
	if owner.Email != "owner@example.test" || !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
		t.Fatal("registration did not normalize email or apply secure cookie attributes")
	}
	var storedPassword, storedToken string
	if err := pool.QueryRow(ctx, "SELECT password_hash FROM users WHERE id = $1", owner.ID).Scan(&storedPassword); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT encode(token_hash, 'hex') FROM sessions WHERE user_id = $1", owner.ID).Scan(&storedToken); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(storedPassword, "$2a$12$") || len(storedToken) != 64 || strings.Contains(storedToken, cookie.Value) {
		t.Fatal("credentials were not stored as expected")
	}

	personal := decodeData[[]workspace.Workspace](t, status(t, req("GET", "/workspaces", cookie, nil), 200))
	if len(personal) != 1 || !personal[0].Personal || personal[0].Role != "owner" {
		t.Fatalf("personal workspace: %+v", personal)
	}
	team := decodeData[workspace.Workspace](t, status(t, req("POST", "/workspaces", cookie, map[string]string{"name": "Team"}), 201))
	teamPath := "/workspaces/" + team.ID.String()
	status(t, req("PATCH", teamPath, cookie, map[string]string{"description": "Design library"}), 200)
	status(t, req("DELETE", teamPath, cookie, map[string]string{"confirmation": "wrong"}), 400)
	status(t, req("GET", teamPath, strangerCookie, nil), 404)

	created := decodeData[document.Document](t, status(t, req("POST", teamPath+"/documents", cookie, map[string]string{"title": "Architecture"}), 201))
	path := "/documents/" + created.ID.String()
	mutate := func(id, revision, title string) document.Mutation {
		commands, _ := json.Marshal([]map[string]string{{"type": "createNode", "title": title}})
		return document.Mutation{ClientMutationID: id, ExpectedRevision: revision, Commands: commands}
	}
	one := mutate("first", "0", "Hosted node")
	answer := status(t, req("POST", path+"/mutations", cookie, one), 200)
	first := decodeData[document.MutationResult](t, answer)
	if first.Document.Revision != "1" || !bytes.Contains(first.Document.Board, []byte("Hosted node")) {
		t.Fatal("edit did not persist")
	}
	retry := status(t, req("POST", path+"/mutations", cookie, one), 200)
	if !bytes.Equal(answer.Data, retry.Data) {
		t.Fatalf("receipt differs from acknowledgement: %s / %s", answer.Data, retry.Data)
	}
	status(t, req("POST", path+"/mutations", cookie, mutate("first", "0", "Different input")), 409)
	stale := status(t, req("POST", path+"/mutations", cookie, mutate("stale", "0", "Stale edit")), 409)
	if stale.Error.Code != "revision_conflict" {
		t.Fatal(stale.Body.String())
	}
	noOp := decodeData[document.MutationResult](t, status(t, req("PATCH", path, cookie, document.Mutation{
		Title: "Architecture", ClientMutationID: "noop", ExpectedRevision: "1",
	}), 200))
	if !noOp.IsNoOp || noOp.Document.Revision != "1" {
		t.Fatal("no-op increased revision")
	}

	if _, err := pool.Exec(ctx, "INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'viewer')", team.ID, viewer.ID); err != nil {
		t.Fatal(err)
	}
	status(t, req("GET", path, viewerCookie, nil), 200)
	status(t, req("POST", path+"/mutations", viewerCookie, mutate("viewer", "1", "Forbidden")), 403)
	status(t, req("POST", path+"/duplicate", viewerCookie, map[string]string{}), 403)
	status(t, req("GET", path, strangerCookie, nil), 404)
	status(t, req("GET", path+"/export", strangerCookie, nil), 404)
	status(t, req("POST", path+"/mutations", strangerCookie, mutate("stranger", "1", "Forbidden")), 404)

	// Both commands are evaluated at revision 1 before either request can begin its commit.
	gate := pausedEngine{worker, make(chan struct{}, 2), make(chan struct{})}
	gatedOptions := options
	gatedOptions.Documents.Engine = gate
	gated := Router(worker.Ready, gatedOptions)
	replies := make(chan apiReply, 2)
	for i := range 2 {
		go func() {
			replies <- request(gated, "POST", path+"/mutations", cookie, mutate("race-"+strconv.Itoa(i), "1", "Concurrent"), testOrigin)
		}()
	}
	awaitWorker := func(ready <-chan struct{}) {
		t.Helper()
		select {
		case <-ready:
		case <-time.After(5 * time.Second):
			t.Fatal("mutation was not evaluated")
		}
	}
	awaitWorker(gate.ready)
	awaitWorker(gate.ready)
	close(gate.resume)
	codes := map[int]int{}
	for range 2 {
		codes[(<-replies).Code]++
	}
	if codes[200] != 1 || codes[409] != 1 {
		t.Fatalf("concurrent writers: %v", codes)
	}

	// Membership is revoked after engine evaluation and before the write transaction.
	if _, err := pool.Exec(ctx, "UPDATE workspace_members SET role='editor' WHERE workspace_id=$1 AND user_id=$2", team.ID, viewer.ID); err != nil {
		t.Fatal(err)
	}
	gate = pausedEngine{worker, make(chan struct{}, 1), make(chan struct{})}
	gatedOptions.Documents.Engine = gate
	gated = Router(worker.Ready, gatedOptions)
	go func() {
		replies <- request(gated, "POST", path+"/mutations", viewerCookie, mutate("revoked", "2", "Revoked edit"), testOrigin)
	}()
	awaitWorker(gate.ready)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if _, err := tx.Exec(ctx, "SELECT id FROM workspaces WHERE id=$1 FOR UPDATE", team.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2", team.ID, viewer.ID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	close(gate.resume)
	status(t, <-replies, 404)

	current := func() document.Document {
		return decodeData[document.Document](t, status(t, req("GET", path, cookie, nil), 200))
	}
	counts := func(revision string, receipts, backups int) {
		t.Helper()
		if d := current(); d.Revision != revision {
			t.Fatalf("revision %s, want %s", d.Revision, revision)
		}
		var gotReceipts, gotBackups int
		if err := pool.QueryRow(ctx, `SELECT
            (SELECT count(*) FROM document_mutations WHERE document_id = $1),
            (SELECT count(*) FROM document_recovery WHERE document_id = $1)`, created.ID).Scan(&gotReceipts, &gotBackups); err != nil {
			t.Fatal(err)
		}
		if gotReceipts != receipts || gotBackups != backups {
			t.Fatalf("receipts/backups %d/%d, want %d/%d", gotReceipts, gotBackups, receipts, backups)
		}
	}
	counts("2", 3, 0)
	exported := status(t, req("GET", path+"/export", cookie, nil), 200).Data
	imported := decodeData[document.Document](t, status(t, req("POST", teamPath+"/documents", cookie, map[string]any{"exchange": exported}), 201))
	if imported.ID == created.ID || imported.Fingerprint != current().Fingerprint {
		t.Fatal("complete export did not round-trip")
	}
	duplicate := decodeData[document.Document](t, status(t, req("POST", path+"/duplicate", cookie, map[string]string{}), 201))
	if duplicate.ID == created.ID || duplicate.Fingerprint != current().Fingerprint {
		t.Fatal("duplication lost identity or content")
	}
	status(t, req("GET", path+"/export?format=context", cookie, nil), 200)
	archive := document.Mutation{ClientMutationID: "archive", ExpectedRevision: "2"}
	status(t, req("POST", path+"/archive", cookie, archive), 200)
	status(t, req("POST", path+"/mutations", cookie, mutate("archived", "3", "Forbidden")), 409)
	status(t, req("POST", path+"/restore", cookie, document.Mutation{ClientMutationID: "restore", ExpectedRevision: "3"}), 200)
	counts("4", 5, 1)

	blank := json.RawMessage(`{"board":{"version":4,"entities":[],"connections":[],"collapsed":[],"openNotes":[]},"viewport":{"x":0,"y":0,"zoom":1}}`)
	replacement := document.Mutation{ClientMutationID: "replace", ExpectedRevision: "4", Exchange: blank}
	status(t, req("POST", path+"/import", cookie, replacement), 409)
	replacement.ConfirmDestructive = true
	for _, table := range []string{"document_recovery", "document_mutations"} {
		// Failure at either insert must roll back the whole commit, including the other insert.
		if _, err := pool.Exec(ctx, "ALTER TABLE "+table+" ADD CONSTRAINT fail_test CHECK (false) NOT VALID"); err != nil {
			t.Fatal(err)
		}
		status(t, req("POST", path+"/import", cookie, replacement), 500)
		counts("4", 5, 1)
		if _, err := pool.Exec(ctx, "ALTER TABLE "+table+" DROP CONSTRAINT fail_test"); err != nil {
			t.Fatal(err)
		}
	}
	replace := decodeData[document.MutationResult](t, status(t, req("POST", path+"/import", cookie, replacement), 200))
	if replace.Document.ID != created.ID || replace.Document.Metadata.ID != created.ID.String() {
		t.Fatal("replacement changed document identity")
	}
	counts("5", 6, 2)
	replacement.ExpectedRevision, replacement.ClientMutationID = "5", "identical"
	status(t, req("POST", path+"/import", cookie, replacement), 200)
	counts("5", 7, 2)

	status(t, req("POST", "/auth/logout", cookie, nil), 200)
	status(t, req("GET", "/auth/me", cookie, nil), 401)
	login := status(t, req("POST", "/auth/login", nil, map[string]string{"email": owner.Email, "password": pass}), 200)
	cookie = login.Result().Cookies()[0]
	counts("5", 7, 2)
	if _, err := pool.Exec(ctx, "UPDATE sessions SET expires_at=now() WHERE user_id=$1", stranger.ID); err != nil {
		t.Fatal(err)
	}
	status(t, req("GET", "/auth/me", strangerCookie, nil), 401)

	// Close the real supervisor and prove unavailable evaluation cannot leave any partial rows.
	worker.Close()
	failure := status(t, req("POST", path+"/mutations", cookie, mutate("worker-down", "5", "Unsaved")), 503)
	if failure.Error.Code != "engine_unavailable" {
		t.Fatal(failure.Body.String())
	}
	counts("5", 7, 2)
	status(t, req("DELETE", teamPath, cookie, map[string]string{"confirmation": "Team"}), 200)
	status(t, req("GET", path, cookie, nil), 404)
}
