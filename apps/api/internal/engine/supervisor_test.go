package engine

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func waitReady(t *testing.T, c *Client) {
	t.Helper()
	deadline := time.Now().Add(6 * time.Second)
	for !c.Ready() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !c.Ready() {
		t.Fatal("worker did not become ready")
	}
}

func readObject(t *testing.T, path string) map[string]any {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var object map[string]any
	if err := json.Unmarshal(data, &object); err != nil {
		t.Fatal(err)
	}
	return object
}

func TestNodeWorkerRoundTrip(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	root, err := filepath.Abs("../../../..")
	if err != nil {
		t.Fatal(err)
	}
	family := readObject(t, filepath.Join(root, "examples/semantic/family-device-management.json"))
	library := readObject(t, filepath.Join(root, "examples/semantic/library-study.json"))
	family["entities"] = append(family["entities"].([]any), map[string]any{
		"id": "intro", "kind": "mindmap", "title": "Family policy",
	})
	client := Start(context.Background(), Config{
		Command: node, Args: []string{"--experimental-strip-types", filepath.Join(root, "apps/engine-worker/src/main.ts")},
	})
	t.Cleanup(client.Close)
	waitReady(t, client)

	meta := map[string]any{"id": "fixture", "title": "Fixture", "createdAt": "2026-12-17T00:00:00Z", "updatedAt": "2026-12-17T00:00:00Z"}
	snapshot := map[string]any{"board": map[string]any{
		"version": 4, "entities": []any{}, "connections": []any{}, "collapsed": []any{}, "openNotes": []any{},
	}, "metadata": meta}
	execution := map[string]any{"timestamp": "2026-12-17T00:00:01Z", "idSeed": "node-worker-fixture"}

	call := func(operation string, fields map[string]any) json.RawMessage {
		t.Helper()
		result, err := client.Call(context.Background(), Request{Operation: operation, DocumentID: "fixture", BaseRevision: "1", Fields: fields})
		if err != nil {
			t.Fatalf("%s: %v", operation, err)
		}
		return result
	}
	compile := func(exchange map[string]any, mode string) map[string]any {
		var compiled map[string]any
		if err := json.Unmarshal(call("compile_exchange", map[string]any{
			"snapshot": snapshot, "execution": execution, "exchange": exchange, "mode": mode,
		}), &compiled); err != nil {
			t.Fatal(err)
		}
		snapshot = map[string]any{"board": compiled["board"], "metadata": compiled["metadata"]}
		return compiled
	}
	if compiled := compile(family, "replace"); compiled["requiresBackup"] != true {
		t.Fatal("replacement was missing its backup requirement")
	}
	compiled := compile(library, "append")
	board := compiled["board"].(map[string]any)
	if len(board["entities"].([]any)) != len(family["entities"].([]any))+len(library["entities"].([]any)) {
		t.Fatal("compiled board dropped entities")
	}

	call("validate_document", map[string]any{"board": board})
	var hash map[string]string
	if err := json.Unmarshal(call("fingerprint", map[string]any{"snapshot": snapshot}), &hash); err != nil || hash["fingerprint"] != compiled["fingerprint"] {
		t.Fatal("fingerprint did not match compiled candidate")
	}
	call("export_context", map[string]any{"snapshot": snapshot, "scope": "board"})
	call("layout", map[string]any{"snapshot": snapshot, "layout": map[string]any{"algorithm": "composition", "mode": "grid", "scope": "all"}})
	call("visual_diagnostics", map[string]any{"snapshot": snapshot})
	var rendered struct {
		PNG      string `json:"png"`
		Metadata struct {
			Width  int `json:"width"`
			Height int `json:"height"`
		} `json:"metadata"`
	}
	if err := json.Unmarshal(call("render_canvas", map[string]any{"snapshot": snapshot, "scope": "board"}), &rendered); err != nil ||
		len(rendered.PNG) < 64 || rendered.Metadata.Width <= 0 || rendered.Metadata.Height <= 0 {
		t.Fatalf("render_canvas returned invalid PNG output: %+v (%v)", rendered.Metadata, err)
	}
	patch := map[string]any{
		"format": "visual-workspace-patch", "version": 2, "documentId": "fixture", "baseFingerprint": hash["fingerprint"],
		"operations": []any{map[string]any{
			"op": "entity.update", "id": "remote-controls",
			"changes": map[string]any{"kind": "semantic", "data": map[string]any{"title": "Updated family policy"}},
		}},
	}
	var candidate map[string]any
	if err := json.Unmarshal(call("evaluate_patch", map[string]any{"snapshot": snapshot, "execution": execution, "patch": patch}), &candidate); err != nil {
		t.Fatal(err)
	}
	if candidate["isNoOp"] != false || candidate["fingerprint"] == hash["fingerprint"] {
		t.Fatal("edit was not reflected in candidate and fingerprint")
	}
	noOp := call("evaluate_commands", map[string]any{"snapshot": snapshot, "execution": execution, "commands": []any{}})
	var unchanged struct {
		Fingerprint string `json:"fingerprint"`
		IsNoOp      bool   `json:"isNoOp"`
	}
	if json.Unmarshal(noOp, &unchanged) != nil || !unchanged.IsNoOp || unchanged.Fingerprint != hash["fingerprint"] {
		t.Fatal("empty transaction changed the document")
	}
	bad, err := client.Call(context.Background(), Request{
		Operation: "evaluate_commands", DocumentID: "fixture", BaseRevision: "1",
		Fields: map[string]any{"snapshot": snapshot, "execution": execution, "commands": []any{
			map[string]any{"type": "renameDocument", "title": "Must be discarded"},
			map[string]any{"type": "moveEntities", "moves": []any{map[string]any{"id": "missing", "position": map[string]int{"x": 0, "y": 0}}}},
		}},
	})
	var domain *DomainError
	if bad != nil || !errors.As(err, &domain) || len(domain.Issues) == 0 ||
		domain.Issues[0].OperationIndex == nil || *domain.Issues[0].OperationIndex != 1 {
		t.Fatalf("invalid transaction leaked candidate or lost operation index: %s, %v", bad, err)
	}
	if !client.Ready() {
		t.Fatal("domain error should not restart a healthy worker")
	}
}

func TestSupervisorDiscardsInterruptedRepliesAndRestarts(t *testing.T) {
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	client := Start(context.Background(), Config{Command: executable, Args: []string{"-test.run=^TestWorkerProcess$", "--", "child"}})
	t.Cleanup(client.Close)
	waitReady(t, client)
	calls := func(ctx context.Context, kind string) (json.RawMessage, error) {
		return client.Call(ctx, Request{
			Operation: "fingerprint", DocumentID: "test", BaseRevision: "42", Fields: map[string]any{"case": kind},
		})
	}
	previous, err := calls(context.Background(), "ok")
	if err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"timeout", "crash", "malformed", "mismatch", "candidate"} {
		t.Run(kind, func(t *testing.T) {
			ctx := context.Background()
			if kind == "timeout" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithTimeout(ctx, 350*time.Millisecond)
				defer cancel()
			}
			request := Request{Operation: "fingerprint", DocumentID: "test", BaseRevision: "42", Fields: map[string]any{"case": kind}}
			if kind == "candidate" {
				request.Operation = "evaluate_commands"
			}
			bad, err := client.Call(ctx, request)
			if bad != nil || (kind == "timeout" && !errors.Is(err, context.DeadlineExceeded)) ||
				(kind != "timeout" && !errors.Is(err, ErrUnavailable)) {
				t.Fatalf("interrupted call returned %s, %v", bad, err)
			}
			deadline := time.Now().Add(6 * time.Second)
			for time.Now().Before(deadline) {
				if client.Ready() {
					next, err := calls(context.Background(), "ok")
					if err == nil && string(next) != string(previous) {
						previous = next
						return
					}
				}
				time.Sleep(10 * time.Millisecond)
			}
			t.Fatal("worker did not restart")
		})
	}
}

func TestWorkerProcess(t *testing.T) {
	if len(os.Args) < 2 || os.Args[len(os.Args)-1] != "child" {
		return
	}
	input := bufio.NewScanner(os.Stdin)
	for input.Scan() {
		var request map[string]any
		if json.Unmarshal(input.Bytes(), &request) != nil {
			os.Exit(1)
		}
		result := map[string]any{"pid": os.Getpid()}
		if request["operation"] == "handshake" {
			result = map[string]any{"build": workerBuild, "boardSchemaVersions": []int{4}, "operations": requiredOperations}
		}
		if request["case"] == "timeout" {
			time.Sleep(time.Second * 10)
		}
		if request["case"] == "crash" {
			_, _ = fmt.Fprint(os.Stdout, "{")
			os.Exit(1)
		}
		if request["case"] == "malformed" {
			_, _ = fmt.Fprintln(os.Stdout, "{")
			continue
		}
		reply := map[string]any{"ok": true, "result": result}
		for _, key := range []string{"protocolVersion", "correlationId", "operation", "documentId", "baseRevision"} {
			reply[key] = request[key]
		}
		if request["case"] == "mismatch" {
			reply["baseRevision"] = "41"
		}
		if json.NewEncoder(os.Stdout).Encode(reply) != nil {
			os.Exit(1)
		}
	}
	os.Exit(0)
}
