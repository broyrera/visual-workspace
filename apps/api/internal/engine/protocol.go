package engine

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
)

const (
	protocolVersion = 1
	workerBuild     = "document-engine-worker/1"
	maxFrameBytes   = 32 * 1024 * 1024
)

var requiredOperations = []string{
	"handshake", "validate_document", "fingerprint", "evaluate_commands", "evaluate_patch",
	"compile_exchange", "export_context", "layout", "visual_diagnostics", "render_canvas", "capabilities",
}

type Request struct {
	Operation    string
	DocumentID   string
	BaseRevision string
	Fields       map[string]any
}

type identity struct {
	ProtocolVersion int     `json:"protocolVersion"`
	CorrelationID   string  `json:"correlationId"`
	Operation       string  `json:"operation"`
	DocumentID      *string `json:"documentId"`
	BaseRevision    *string `json:"baseRevision"`
}

type Issue struct {
	Code           string `json:"code"`
	Path           string `json:"path"`
	Message        string `json:"message"`
	EntityID       string `json:"entityId,omitempty"`
	OperationIndex *int   `json:"operationIndex,omitempty"`
}

type DomainError struct {
	Code    string  `json:"code"`
	Message string  `json:"message"`
	Issues  []Issue `json:"issues,omitempty"`
}

func (e *DomainError) Error() string { return e.Code + ": " + e.Message }

type response struct {
	identity
	OK     *bool           `json:"ok"`
	Result json.RawMessage `json:"result"`
	Error  *DomainError    `json:"error"`
}

var fingerprint = regexp.MustCompile(`^[a-f0-9]{64}$`)

func encodeRequest(req Request, id string) ([]byte, identity, error) {
	want := identity{ProtocolVersion: protocolVersion, CorrelationID: id, Operation: req.Operation}
	if req.Operation != "handshake" && req.Operation != "capabilities" {
		revision, err := strconv.ParseInt(req.BaseRevision, 10, 64)
		if req.DocumentID == "" || len(req.DocumentID) > 200 || err != nil || revision < 0 || strconv.FormatInt(revision, 10) != req.BaseRevision {
			return nil, want, errors.New("worker request requires a document ID and canonical base revision")
		}
		want.DocumentID = &req.DocumentID
		want.BaseRevision = &req.BaseRevision
	}
	frame := make(map[string]any, len(req.Fields)+5)
	for key, value := range req.Fields {
		frame[key] = value
	}
	frame["protocolVersion"] = want.ProtocolVersion
	frame["correlationId"] = want.CorrelationID
	frame["operation"] = want.Operation
	frame["documentId"] = want.DocumentID
	frame["baseRevision"] = want.BaseRevision
	data, err := json.Marshal(frame)
	if err != nil {
		return nil, want, err
	}
	if len(data) > maxFrameBytes {
		return nil, want, &DomainError{Code: "too_large", Message: "The worker request exceeds the frame size limit."}
	}
	if JSONTooDeep(data, 96) {
		return nil, want, &DomainError{Code: "too_deep", Message: "The worker request exceeds the JSON nesting limit."}
	}
	return append(data, '\n'), want, nil
}

// JSONTooDeep checks nesting in syntactically valid JSON, ignoring brackets in strings.
func JSONTooDeep(body []byte, limit int) bool {
	depth := 0
	inString := false
	for i := 0; i < len(body); i++ {
		ch := body[i]
		if inString {
			switch ch {
			case '\\':
				i++
			case '"':
				inString = false
			}
			continue
		}
		switch ch {
		case '"':
			inString = true
		case '{', '[':
			depth++
			if depth > limit {
				return true
			}
		case '}', ']':
			depth--
		}
	}
	return false
}

func sameValue(a, b *string) bool {
	return a == nil && b == nil || a != nil && b != nil && *a == *b
}

func decodeResponse(frame []byte, want identity) (response, error) {
	var got response
	decoder := json.NewDecoder(bytes.NewReader(frame))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&got); err != nil {
		return got, fmt.Errorf("malformed worker response: %w", err)
	}
	if decoder.Decode(new(json.RawMessage)) != io.EOF {
		return got, errors.New("worker response contains trailing data")
	}
	if got.ProtocolVersion != want.ProtocolVersion || got.CorrelationID != want.CorrelationID ||
		got.Operation != want.Operation || !sameValue(got.DocumentID, want.DocumentID) || !sameValue(got.BaseRevision, want.BaseRevision) {
		return got, errors.New("worker response did not match the active request")
	}
	if got.OK == nil {
		return got, errors.New("worker response is missing its outcome")
	}
	if !*got.OK {
		if got.Error == nil || got.Error.Code == "" || got.Error.Message == "" || got.Result != nil {
			return got, errors.New("worker failure has an invalid envelope")
		}
		return got, nil
	}
	if got.Error != nil || len(got.Result) == 0 || got.Result[0] != '{' {
		return got, errors.New("worker success must contain a result object")
	}
	switch want.Operation {
	case "evaluate_commands", "evaluate_patch", "compile_exchange":
		if !validCandidate(got.Result, *want.DocumentID) {
			return got, errors.New("worker returned an invalid transaction candidate")
		}
	}
	return got, nil
}

func validCandidate(result json.RawMessage, documentID string) bool {
	var candidate struct {
		Board struct {
			Version     int               `json:"version"`
			Entities    []json.RawMessage `json:"entities"`
			Connections []json.RawMessage `json:"connections"`
			Collapsed   []string          `json:"collapsed"`
			OpenNotes   []string          `json:"openNotes"`
		} `json:"board"`
		Metadata struct {
			ID        string `json:"id"`
			Title     string `json:"title"`
			CreatedAt string `json:"createdAt"`
			UpdatedAt string `json:"updatedAt"`
		} `json:"metadata"`
		Fingerprint string   `json:"fingerprint"`
		AffectedIDs []string `json:"affectedIds"`
		CreatedIDs  []string `json:"createdIds"`
		Warnings    []string `json:"warnings"`
		IsNoOp      *bool    `json:"isNoOp"`
		Backup      *bool    `json:"requiresBackup"`
		Diff        struct {
			IsNoOp                *bool             `json:"isNoOp"`
			DestructiveOperations []json.RawMessage `json:"destructiveOperations"`
		} `json:"diff"`
	}
	return json.Unmarshal(result, &candidate) == nil &&
		candidate.Board.Version == 4 && candidate.Board.Entities != nil && candidate.Board.Connections != nil &&
		candidate.Board.Collapsed != nil && candidate.Board.OpenNotes != nil &&
		candidate.Metadata.ID == documentID && candidate.Metadata.Title != "" &&
		candidate.Metadata.CreatedAt != "" && candidate.Metadata.UpdatedAt != "" &&
		fingerprint.MatchString(candidate.Fingerprint) &&
		candidate.AffectedIDs != nil && candidate.CreatedIDs != nil && candidate.Warnings != nil &&
		candidate.Backup != nil && candidate.IsNoOp != nil && candidate.Diff.IsNoOp != nil &&
		*candidate.IsNoOp == *candidate.Diff.IsNoOp && candidate.Diff.DestructiveOperations != nil
}

func compatible(data json.RawMessage) bool {
	var info struct {
		Build               string   `json:"build"`
		BoardSchemaVersions []int    `json:"boardSchemaVersions"`
		Operations          []string `json:"operations"`
	}
	if json.Unmarshal(data, &info) != nil || info.Build != workerBuild ||
		len(info.BoardSchemaVersions) != 1 || info.BoardSchemaVersions[0] != 4 {
		return false
	}
	available := make(map[string]bool, len(info.Operations))
	for _, operation := range info.Operations {
		available[operation] = true
	}
	for _, operation := range requiredOperations {
		if !available[operation] {
			return false
		}
	}
	return true
}
