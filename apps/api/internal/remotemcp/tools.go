package remotemcp

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/broyrera/visual-workspace/apps/api/internal/agent"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/broyrera/visual-workspace/apps/api/internal/engine"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type tools struct {
	workspaces workspace.Service
	documents  document.Service
}

type documentInput struct {
	DocumentID string `json:"documentId"`
}
type workspaceInput struct {
	WorkspaceID string `json:"workspaceId"`
}
type createInput struct {
	workspaceInput
	Title            string          `json:"title"`
	ClientMutationID string          `json:"clientMutationId"`
	Exchange         json.RawMessage `json:"exchange"`
}
type revisionInput struct {
	documentInput
	ExpectedRevision string `json:"expectedRevision"`
	ClientMutationID string `json:"clientMutationId"`
}
type patchInput struct {
	revisionInput
	Patch              json.RawMessage `json:"patch"`
	ConfirmDestructive bool            `json:"confirmDestructive"`
}
type exchangeInput struct {
	revisionInput
	Exchange           json.RawMessage `json:"exchange"`
	ConfirmDestructive bool            `json:"confirmDestructive"`
	Mode               string          `json:"mode"`
}
type layoutInput struct {
	revisionInput
	Layout json.RawMessage `json:"layout"`
}
type contextInput struct {
	documentInput
	Scope           string   `json:"scope"`
	EntityIDs       []string `json:"entityIds"`
	IncludeNotes    *bool    `json:"includeNotes"`
	IncludeGeometry *bool    `json:"includeGeometry"`
}
type renderRegion struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
}
type renderInput struct {
	documentInput
	Scope      string        `json:"scope"`
	EntityIDs  []string      `json:"entityIds"`
	Region     *renderRegion `json:"region"`
	MaxWidth   *int          `json:"maxWidth"`
	MaxHeight  *int          `json:"maxHeight"`
	Background *bool         `json:"background"`
}

type props map[string]any

func property(kind, description string) props {
	return props{"type": kind, "description": description}
}

func commonRevisionProps() props {
	return props{
		"documentId":       property("string", "Document ID returned by list_documents."),
		"expectedRevision": property("string", "Exact decimal-string revision from the last canonical read."),
		"clientMutationId": property("string", "A fresh ID for a logical edit. Reuse it with the same arguments to retry."),
	}
}

func (t tools) register(server *mcp.Server) {
	docProps := props{"documentId": property("string", "Explicit hosted document ID.")}
	docRequired := []string{"documentId"}
	workspaceProp := property("string", "Workspace ID returned by list_workspaces.")
	revisionRequired := []string{"documentId", "expectedRevision", "clientMutationId"}
	add(server, "list_workspaces", "List workspaces in this credential's scope.", nil, nil, true, t.listWorkspaces)
	add(server, "list_documents", "List hosted documents in the selected workspace and credential scope.", props{"workspaceId": workspaceProp},
		[]string{"workspaceId"}, true, t.listDocuments)
	add(server, "get_document", "Read hosted document metadata, fingerprint, and current decimal-string revision.", docProps, docRequired, true, t.getDocument)
	add(server, "get_canvas_state", "Read the complete canonical board, including semantic entities and ERD relationships.", docProps, docRequired, true, t.getState)
	add(server, "get_canvas_capabilities", "Read the hosted engine's schema versions, semantic types, ports, and diagnostic capabilities.", nil, nil, true, t.capabilities)
	contextProps := props{
		"documentId": docProps["documentId"], "scope": props{"type": "string", "enum": []string{"board", "selection", "subtree", "neighborhood"}},
		"entityIds":       props{"type": "array", "items": props{"type": "string"}},
		"includeNotes":    property("boolean", "Include notes. Defaults to true."),
		"includeGeometry": property("boolean", "Include positions and geometry. Defaults to true."),
	}
	add(server, "get_canvas_context", "Read structured canonical context for a board, selection, subtree, or neighborhood.", contextProps, docRequired, true, t.getContext)
	add(server, "check_canvas", "Run headless visual and layout diagnostics on the canonical board.", docProps, docRequired, true, t.checkCanvas)
	renderProps := props{
		"documentId": docProps["documentId"],
		"scope":      props{"type": "string", "enum": []string{"board", "selection", "region"}},
		"entityIds":  props{"type": "array", "items": props{"type": "string"}},
		"region": props{"type": "object", "additionalProperties": false, "properties": props{
			"x": property("number", "Region X."), "y": property("number", "Region Y."),
			"width": property("number", "Region width."), "height": property("number", "Region height."),
		}, "required": []string{"x", "y", "width", "height"}},
		"maxWidth":   property("integer", "Maximum PNG width in pixels (64-2048)."),
		"maxHeight":  property("integer", "Maximum PNG height in pixels (64-2048)."),
		"background": property("boolean", "Include canvas background and dot grid. Defaults to true."),
	}
	add(server, "get_canvas_render", "Render a read-only PNG of the board, selection/frame, or region for visual inspection.", renderProps, docRequired, true, t.render)
	add(server, "create_document", "Create an explicitly requested document with a workspace-scoped write credential.",
		props{"workspaceId": workspaceProp, "title": property("string", "New document title."),
			"clientMutationId": commonRevisionProps()["clientMutationId"],
			"exchange":         property("object", "Optional Visual Workspace exchange to seed the new document.")},
		[]string{"workspaceId", "title", "clientMutationId"}, false, t.create)
	previewProps := commonRevisionProps()
	previewProps["patch"] = property("object", "Visual Workspace patch version 1 or 2.")
	add(server, "preview_canvas_patch", "Evaluate a patch without saving. Reuse its mutation ID for apply_canvas_patch.",
		previewProps, append(append([]string(nil), revisionRequired...), "patch"), true, t.preview)
	patchProps := commonRevisionProps()
	patchProps["patch"] = previewProps["patch"]
	patchProps["confirmDestructive"] = property("boolean", "Set true after review if the preview requires destructive confirmation.")
	add(server, "apply_canvas_patch", "Commit a versioned patch against the selected document's expected revision.",
		patchProps, append(append([]string(nil), revisionRequired...), "patch"), false, t.apply)
	importProps := commonRevisionProps()
	importProps["exchange"] = property("object", "Versioned Visual Workspace compact or full exchange.")
	importProps["mode"] = props{"type": "string", "enum": []string{"append", "replace"}, "description": "Defaults to append for compact exchange."}
	importProps["confirmDestructive"] = property("boolean", "Required to replace an existing document.")
	add(server, "import_diagram", "Append a compact exchange to an explicit document, or replace it with explicit confirmation.",
		importProps, append(append([]string(nil), revisionRequired...), "exchange"), false, t.importDiagram)
	layoutProps := commonRevisionProps()
	layoutProps["layout"] = props{"type": "object", "required": []string{"algorithm", "scope"}, "properties": props{
		"algorithm":   props{"type": "string", "enum": []string{"mindmap", "composition"}},
		"scope":       props{"type": "string", "enum": []string{"all", "root", "subtree", "selection", "container"}},
		"mode":        props{"type": "string", "enum": []string{"free", "hierarchy", "layered", "grid", "linear-horizontal", "linear-vertical"}},
		"entityIds":   props{"type": "array", "items": props{"type": "string"}},
		"containerId": property("string", "Container ID for container scope."),
		"direction":   props{"type": "string", "enum": []string{"RIGHT", "LEFT", "UP", "DOWN"}},
		"spacing":     property("number", "Gap between objects."), "levels": property("number", "Gap between levels."),
		"padding": property("number", "Container padding."), "columns": property("integer", "Grid columns."),
		"fitContainer": property("boolean", "Fit the container to its arranged children."),
	}, "additionalProperties": false}
	add(server, "layout_canvas", "Apply a shared-engine layout to an explicit document against its expected revision.",
		layoutProps, append(append([]string(nil), revisionRequired...), "layout"), false, t.layout)
}

func add[In any](server *mcp.Server, name, description string, properties props, required []string, readOnly bool,
	call func(context.Context, agent.Credential, In) (any, error),
) {
	schema := props{"type": "object", "additionalProperties": false}
	if properties != nil {
		schema["properties"] = properties
	}
	if len(required) != 0 {
		schema["required"] = required
	}
	server.AddTool(&mcp.Tool{Name: name, Description: description, InputSchema: schema, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: readOnly}},
		func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			credential, ok := ctx.Value(credentialKey{}).(agent.Credential)
			if !ok {
				return failure(database.ErrUnauthenticated), nil
			}
			var input In
			raw := bytes.TrimSpace(req.Params.Arguments)
			if len(raw) > 0 && !bytes.Equal(raw, []byte("null")) {
				decoder := json.NewDecoder(bytes.NewReader(raw))
				decoder.DisallowUnknownFields()
				if raw[0] != '{' || !json.Valid(raw) || decoder.Decode(&input) != nil {
					return failure(database.ErrInvalid), nil
				}
			}
			result, err := call(ctx, credential, input)
			if err != nil {
				return failure(err), nil
			}
			if direct, ok := result.(*mcp.CallToolResult); ok {
				return direct, nil
			}
			return toolResult(result, false), nil
		})
}

func toolResult(result any, failed bool) *mcp.CallToolResult {
	data, err := json.Marshal(result)
	if err != nil {
		data, failed = []byte(`{"code":"internal_error","message":"Could not encode tool result."}`), true
	}
	return &mcp.CallToolResult{
		StructuredContent: json.RawMessage(data), Content: []mcp.Content{&mcp.TextContent{Text: string(data)}}, IsError: failed,
	}
}

func failure(err error) *mcp.CallToolResult {
	var conflict *document.RevisionConflict
	var domain *engine.DomainError
	result := props{}
	switch {
	case errors.As(err, &conflict):
		result["code"], result["message"], result["currentRevision"] = "revision_conflict", "Read the current document and prepare a new patch.", conflict.Current
	case errors.As(err, &domain) && domain.Code != "engine_failure":
		result["code"], result["message"], result["issues"] = domain.Code, domain.Message, domain.Issues
	case errors.Is(err, database.ErrUnauthenticated):
		result["code"], result["message"] = "invalid_credential", "The agent credential has expired or was revoked."
	case errors.Is(err, database.ErrForbidden), errors.Is(err, database.ErrNotFound):
		result["code"], result["message"] = "access_denied", "The current credential scope or workspace role does not permit this operation."
	case errors.Is(err, database.ErrInvalid):
		result["code"], result["message"] = "invalid_arguments", "Provide the documented fields, explicit scope IDs, and a decimal-string revision for edits."
	case errors.Is(err, document.ErrConfirmation):
		result["code"], result["message"] = "confirmation_required", err.Error()
	case errors.Is(err, document.ErrArchived):
		result["code"], result["message"] = "document_archived", err.Error()
	case errors.Is(err, document.ErrMutationID):
		result["code"], result["message"] = "mutation_id_reused", err.Error()
	case errors.Is(err, document.ErrEngine), domain != nil:
		result["code"], result["message"] = "engine_unavailable", "The document engine is temporarily unavailable."
	default:
		result["code"], result["message"] = "internal_error", "The operation could not be completed."
	}
	return toolResult(result, true)
}

func (t tools) listWorkspaces(ctx context.Context, c agent.Credential, _ struct{}) (any, error) {
	w, err := t.workspaces.Read(ctx, c.WorkspaceID, c.OwnerUserID)
	if err != nil {
		return nil, err
	}
	return props{"workspaces": []workspace.Workspace{w}, "documentScope": c.DocumentID, "permission": c.Permission,
		"canWrite": c.Permission == "write" && workspace.WriteAllowed(w.Role)}, nil
}

func (t tools) listDocuments(ctx context.Context, c agent.Credential, input workspaceInput) (any, error) {
	id, err := database.UUID(input.WorkspaceID)
	if err != nil {
		return nil, database.ErrInvalid
	}
	if id != c.WorkspaceID {
		return nil, database.ErrForbidden
	}
	if c.DocumentID.Valid {
		doc, err := t.documents.ReadAsAgent(ctx, c, c.DocumentID)
		if err != nil {
			return nil, err
		}
		return props{"documents": []any{metadata(doc)}}, nil
	}
	list, err := t.documents.List(ctx, id, c.OwnerUserID, "")
	return props{"documents": list}, err
}

func metadata(doc document.Document) props {
	return props{"id": doc.ID, "workspaceId": doc.WorkspaceID, "title": doc.Metadata.Title, "metadata": doc.Metadata, "revision": doc.Revision,
		"fingerprint": doc.Fingerprint, "archivedAt": doc.ArchivedAt, "role": doc.Role}
}

func (t tools) getDocument(ctx context.Context, c agent.Credential, input documentInput) (any, error) {
	doc, err := t.read(ctx, c, input.DocumentID)
	return metadata(doc), err
}

func (t tools) getState(ctx context.Context, c agent.Credential, input documentInput) (any, error) {
	return t.read(ctx, c, input.DocumentID)
}

func (t tools) capabilities(ctx context.Context, c agent.Credential, _ struct{}) (any, error) {
	access, err := t.workspaces.Read(ctx, c.WorkspaceID, c.OwnerUserID)
	if err != nil {
		return nil, err
	}
	raw, err := t.documents.Engine.Call(ctx, engine.Request{Operation: "capabilities"})
	if err != nil {
		return nil, document.ErrEngine
	}
	return props{"capabilities": raw, "permission": c.Permission, "canWrite": c.Permission == "write" && workspace.WriteAllowed(access.Role)}, nil
}

func (t tools) getContext(ctx context.Context, c agent.Credential, input contextInput) (any, error) {
	if input.Scope == "" {
		input.Scope = "board"
	}
	fields := map[string]any{"scope": input.Scope, "includeNotes": input.IncludeNotes == nil || *input.IncludeNotes,
		"includeGeometry": input.IncludeGeometry == nil || *input.IncludeGeometry}
	if input.EntityIDs != nil {
		fields["entityIds"] = input.EntityIDs
	}
	return t.engineRead(ctx, c, input.DocumentID, "export_context", "context", fields)
}

func (t tools) checkCanvas(ctx context.Context, c agent.Credential, input documentInput) (any, error) {
	return t.engineRead(ctx, c, input.DocumentID, "visual_diagnostics", "diagnostics", map[string]any{})
}

func (t tools) render(ctx context.Context, c agent.Credential, input renderInput) (any, error) {
	id, err := database.UUID(input.DocumentID)
	if err != nil {
		return nil, database.ErrInvalid
	}
	scope := input.Scope
	if scope == "" {
		scope = "board"
	}
	if (scope == "region") != (input.Region != nil) || (input.EntityIDs != nil && scope != "selection") {
		return nil, &engine.DomainError{Code: "invalid_render_request", Message: "Provide region bounds only for region scope and entityIds only for selection scope."}
	}
	fields := map[string]any{"scope": scope}
	if input.EntityIDs != nil {
		fields["entityIds"] = input.EntityIDs
	}
	if input.Region != nil {
		fields["region"] = map[string]any{"x": input.Region.X, "y": input.Region.Y, "width": input.Region.Width, "height": input.Region.Height}
	}
	if input.MaxWidth != nil {
		fields["maxWidth"] = *input.MaxWidth
	}
	if input.MaxHeight != nil {
		fields["maxHeight"] = *input.MaxHeight
	}
	if input.Background != nil {
		fields["background"] = *input.Background
	}
	doc, raw, err := t.documents.ReadWithEngine(ctx, c, id, "render_canvas", fields)
	if err != nil {
		return nil, err
	}
	var workerResult struct {
		PNG      string          `json:"png"`
		Metadata json.RawMessage `json:"metadata"`
	}
	if err := json.Unmarshal(raw, &workerResult); err != nil || workerResult.PNG == "" {
		return nil, document.ErrEngine
	}
	pngBytes, err := base64.StdEncoding.DecodeString(workerResult.PNG)
	if err != nil {
		return nil, document.ErrEngine
	}
	structured := props{"documentId": doc.ID, "revision": doc.Revision, "fingerprint": doc.Fingerprint, "metadata": workerResult.Metadata}
	data, err := json.Marshal(structured)
	if err != nil {
		return nil, err
	}
	return &mcp.CallToolResult{
		StructuredContent: json.RawMessage(data),
		Content: []mcp.Content{
			&mcp.TextContent{Text: string(data)},
			&mcp.ImageContent{Data: pngBytes, MIMEType: "image/png"},
		},
	}, nil
}

func (t tools) read(ctx context.Context, c agent.Credential, value string) (document.Document, error) {
	id, err := database.UUID(value)
	if err != nil {
		return document.Document{}, database.ErrInvalid
	}
	return t.documents.ReadAsAgent(ctx, c, id)
}

func (t tools) engineRead(ctx context.Context, c agent.Credential, value, operation, key string, fields map[string]any) (any, error) {
	id, err := database.UUID(value)
	if err != nil {
		return nil, database.ErrInvalid
	}
	doc, raw, err := t.documents.ReadWithEngine(ctx, c, id, operation, fields)
	return props{"documentId": doc.ID, "revision": doc.Revision, "fingerprint": doc.Fingerprint, key: raw}, err
}

func (t tools) create(ctx context.Context, c agent.Credential, input createInput) (any, error) {
	id, err := database.UUID(input.WorkspaceID)
	if err != nil || strings.TrimSpace(input.Title) == "" {
		return nil, database.ErrInvalid
	}
	doc, err := t.documents.CreateAsAgent(ctx, c, id, input.Title, input.ClientMutationID, input.Exchange)
	return props{"document": metadata(doc)}, err
}

func (t tools) preview(ctx context.Context, c agent.Credential, input patchInput) (any, error) {
	id, err := database.UUID(input.DocumentID)
	if err != nil || input.Patch == nil || input.ConfirmDestructive {
		return nil, database.ErrInvalid
	}
	return t.documents.PreviewPatch(ctx, c, id, input.ExpectedRevision, input.ClientMutationID, input.Patch)
}

func (t tools) apply(ctx context.Context, c agent.Credential, input patchInput) (any, error) {
	return t.mutate(ctx, c, input.revisionInput, "mutations", document.Mutation{Patch: input.Patch, ConfirmDestructive: input.ConfirmDestructive})
}

func (t tools) importDiagram(ctx context.Context, c agent.Credential, input exchangeInput) (any, error) {
	mode := input.Mode
	if mode == "" {
		mode = "append"
	}
	if mode == "replace" && !input.ConfirmDestructive {
		return nil, document.ErrConfirmation
	}
	return t.mutate(ctx, c, input.revisionInput, "import", document.Mutation{
		Exchange: input.Exchange, ImportMode: mode, ConfirmDestructive: input.ConfirmDestructive,
	})
}

func (t tools) layout(ctx context.Context, c agent.Credential, input layoutInput) (any, error) {
	if input.Layout == nil {
		return nil, database.ErrInvalid
	}
	return t.mutate(ctx, c, input.revisionInput, "layout", document.Mutation{Layout: input.Layout})
}

func (t tools) mutate(ctx context.Context, c agent.Credential, input revisionInput, kind string, mutation document.Mutation) (any, error) {
	id, err := database.UUID(input.DocumentID)
	if err != nil {
		return nil, database.ErrInvalid
	}
	mutation.ExpectedRevision, mutation.ClientMutationID = input.ExpectedRevision, input.ClientMutationID
	data, err := t.documents.MutateAsAgent(ctx, c, id, kind, mutation)
	if err != nil {
		return nil, err
	}
	var receipt document.MutationResult
	if err := json.Unmarshal(data, &receipt); err != nil {
		return nil, fmt.Errorf("decode agent commit receipt: %w", err)
	}
	return props{"document": metadata(receipt.Document), "isNoOp": receipt.IsNoOp,
		"affectedIds": receipt.AffectedIDs, "createdIds": receipt.CreatedIDs, "warnings": receipt.Warnings}, nil
}
