package collaboration

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"time"

	"github.com/broyrera/visual-workspace/apps/api/internal/auth"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/broyrera/visual-workspace/apps/api/internal/document"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	maxConnections        = 128
	maxConnectionsPerUser = 8
	queueSize             = 64
	accessInterval        = 5 * time.Second
	presenceExpiry        = 30 * time.Second
)

type Hub struct {
	ctx     context.Context
	origin  string
	q       *queries.Queries
	mu      sync.Mutex
	clients map[*client]struct{}
}

type client struct {
	session       auth.Session
	cancel        context.CancelFunc
	out           chan event
	peer          Peer
	documentID    pgtype.UUID
	access        queries.CollaborationAccessRow
	lastRevision  int64
	lastPresence  time.Time
	lastSubscribe time.Time
	closing       bool
}

func New(ctx context.Context, pool *pgxpool.Pool, origin string) *Hub {
	h := &Hub{ctx: ctx, origin: origin, q: queries.New(pool), clients: make(map[*client]struct{})}
	go func() {
		ticker := time.NewTicker(accessInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				h.refresh(pgtype.UUID{})
			}
		}
	}()
	return h
}

func (h *Hub) add(c *client) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.ctx.Err() != nil || len(h.clients) >= maxConnections {
		return false
	}
	count := 0
	for other := range h.clients {
		if other.session.User.ID == c.session.User.ID {
			count++
		}
	}
	if count >= maxConnectionsPerUser {
		return false
	}
	h.clients[c] = struct{}{}
	return true
}

func (h *Hub) remove(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.clients, c)
	h.unsubscribe(c)
}

func (h *Hub) send(c *client, e event) bool {
	if c.closing {
		return false
	}
	e.Version = version
	select {
	case c.out <- e:
		c.closing = e.closeAfter
		return true
	default:
		c.closing = true
		c.cancel() // A slow client reconnects and reads the canonical revision.
		return false
	}
}

func (h *Hub) peers(c *client, e event) {
	for other := range h.clients {
		if other != c && other.documentID == c.documentID {
			h.send(other, e)
		}
	}
}

func (h *Hub) unsubscribe(c *client) {
	if !c.documentID.Valid {
		return
	}
	h.peers(c, event{Type: "presence.removed", DocumentID: c.documentID.String(), ConnectionID: c.peer.ConnectionID})
	c.documentID = pgtype.UUID{}
	c.access = queries.CollaborationAccessRow{}
	c.peer.Presence = Presence{}
	c.lastPresence = time.Time{}
}

func (h *Hub) subscribe(ctx context.Context, c *client, id pgtype.UUID) {
	access, err := h.q.CollaborationAccess(ctx, queries.CollaborationAccessParams{DocumentID: id, SessionID: c.session.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		h.send(c, event{Type: "access.revoked", DocumentID: id.String(), Code: "document_unavailable"})
		return
	}
	if err != nil {
		h.send(c, event{Type: "resync.required", DocumentID: id.String(), Code: "temporarily_unavailable", closeAfter: true})
		return
	}
	changed := c.documentID != id
	if changed {
		h.unsubscribe(c)
	}
	c.documentID, c.access = id, access
	h.announce(c)
	peers := []Peer{}
	for other := range h.clients {
		if other != c && other.documentID == id && !other.closing {
			peers = append(peers, other.peer)
		}
	}
	h.send(c, event{Type: "presence.snapshot", DocumentID: id.String(), Peers: peers})
	if changed {
		h.presence(c)
	}
}

func (h *Hub) announce(c *client) {
	c.lastRevision = c.access.Revision
	h.send(c, event{Type: "subscribed", DocumentID: c.documentID.String(), ConnectionID: c.peer.ConnectionID,
		Revision: strconv.FormatInt(c.access.Revision, 10), Role: c.access.Role,
		Archived: c.access.ArchivedAt.Valid, Shared: c.access.Shared})
}

func (h *Hub) presence(c *client) {
	peer := c.peer
	h.peers(c, event{Type: "presence.updated", DocumentID: c.documentID.String(), Peer: &peer})
}

// checkAccess is called with the hub lock held, so changes in authorization and queued messages remain ordered.
func (h *Hub) checkAccess(ctx context.Context, c *client) bool {
	if c.closing || !c.documentID.Valid {
		return false
	}
	access, err := h.q.CollaborationAccess(ctx, queries.CollaborationAccessParams{DocumentID: c.documentID, SessionID: c.session.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		id := c.documentID.String()
		h.unsubscribe(c)
		h.send(c, event{Type: "access.revoked", DocumentID: id, Code: "document_unavailable"})
		return false
	}
	if err != nil {
		return false
	}
	changed := access.Role != c.access.Role || access.Shared != c.access.Shared || access.ArchivedAt.Valid != c.access.ArchivedAt.Valid
	c.access = access
	if changed {
		h.announce(c)
	}
	return true
}

func (h *Hub) Publish(commit document.Commit) {
	ctx, cancel := context.WithTimeout(h.ctx, 2*time.Second)
	defer cancel()
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		if c.documentID != commit.DocumentID || c.lastRevision >= commit.Revision || !h.checkAccess(ctx, c) {
			continue
		}
		if h.send(c, event{Type: "document.committed", DocumentID: commit.DocumentID.String(),
			Revision: strconv.FormatInt(commit.Revision, 10), MutationID: commit.MutationID, ActorID: commit.ActorID.String(), AgentID: commit.AgentID.String(), AgentName: commit.AgentName, AffectedIDs: commit.AffectedIDs}) &&
			commit.Revision > c.lastRevision {
			c.lastRevision = commit.Revision
		}
	}
}

func (h *Hub) WorkspaceChanged(id pgtype.UUID) { h.refresh(id) }

func (h *Hub) SessionRevoked(id pgtype.UUID) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		if c.session.ID == id {
			h.revokeSession(c)
		}
	}
}

func (h *Hub) revokeSession(c *client) {
	h.unsubscribe(c)
	h.send(c, event{Type: "access.revoked", Code: "session_expired", closeAfter: true})
}

func (h *Hub) refresh(workspace pgtype.UUID) {
	ctx, cancel := context.WithTimeout(h.ctx, 2*time.Second)
	defer cancel()
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		if c.closing || workspace.Valid && c.access.WorkspaceID != workspace {
			continue
		}
		if !workspace.Valid {
			active, err := h.q.SessionActive(ctx, c.session.ID)
			if err != nil {
				continue
			}
			if !active {
				h.revokeSession(c)
				continue
			}
		}
		if !h.checkAccess(ctx, c) {
			continue
		}
		if c.access.Revision > c.lastRevision {
			h.send(c, event{Type: "resync.required", DocumentID: c.documentID.String(), Revision: strconv.FormatInt(c.access.Revision, 10)})
			c.lastRevision = c.access.Revision
		}
		if !c.lastPresence.IsZero() && time.Since(c.lastPresence) > presenceExpiry {
			c.lastPresence = time.Time{}
			c.peer.Presence = Presence{}
			h.presence(c)
		}
	}
}

func (h *Hub) handle(ctx context.Context, c *client, in message) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.closing {
		return
	}
	if in.Version != version {
		h.send(c, event{Type: "error", Code: "unsupported_version", closeAfter: true})
		return
	}
	switch in.Type {
	case "subscribe":
		if time.Since(c.lastSubscribe) < 500*time.Millisecond {
			return
		}
		c.lastSubscribe = time.Now()
		id, err := database.UUID(in.DocumentID)
		if err != nil {
			h.send(c, event{Type: "error", Code: "invalid_document"})
			return
		}
		h.subscribe(ctx, c, id)
	case "unsubscribe":
		h.unsubscribe(c)
	case "presence.update":
		if !validPresence(in.Presence) || !c.documentID.Valid || time.Since(c.lastPresence) < 80*time.Millisecond {
			return
		}
		if !h.checkAccess(ctx, c) {
			return
		}
		c.peer.Presence = *in.Presence
		c.lastPresence = time.Now()
		h.presence(c)
	case "ping":
		h.send(c, event{Type: "pong"})
	default:
		h.send(c, event{Type: "error", Code: "unknown_message"})
	}
}

func validPresence(p *Presence) bool {
	if p == nil || len(p.SelectedIDs) > 32 {
		return false
	}
	if p.Cursor != nil && (p.Cursor.X < -1e9 || p.Cursor.X > 1e9 || p.Cursor.Y < -1e9 || p.Cursor.Y > 1e9) {
		return false
	}
	for _, id := range p.SelectedIDs {
		if id == "" || len(id) > 200 {
			return false
		}
	}
	return true
}
