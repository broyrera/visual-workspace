package collaboration

const version = 1
const maxMessageBytes = 8 * 1024

type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

type Presence struct {
	Cursor      *Point   `json:"cursor"`
	SelectedIDs []string `json:"selectedIds"`
	Editing     bool     `json:"editing"`
}

type Peer struct {
	Presence
	ConnectionID string `json:"connectionId"`
	UserID       string `json:"userId"`
	DisplayName  string `json:"displayName"`
}

type message struct {
	Version    int       `json:"version"`
	Type       string    `json:"type"`
	DocumentID string    `json:"documentId,omitempty"`
	Presence   *Presence `json:"presence,omitempty"`
}

type event struct {
	Version      int    `json:"version"`
	Type         string `json:"type"`
	DocumentID   string `json:"documentId,omitempty"`
	ConnectionID string `json:"connectionId,omitempty"`
	Revision     string `json:"revision,omitempty"`
	MutationID   string `json:"mutationId,omitempty"`
	ActorID      string `json:"actorId,omitempty"`
	AgentID      string   `json:"agentId,omitempty"`
	AgentName    string   `json:"agentName,omitempty"`
	AffectedIDs  []string `json:"affectedIds,omitempty"`
	Role         string   `json:"role,omitempty"`
	Archived     bool   `json:"archived,omitempty"`
	Shared       bool   `json:"shared,omitempty"`
	Peers        []Peer `json:"peers,omitempty"`
	Peer         *Peer  `json:"peer,omitempty"`
	Code         string `json:"code,omitempty"`
	closeAfter   bool
}
