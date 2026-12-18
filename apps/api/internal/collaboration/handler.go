package collaboration

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/broyrera/visual-workspace/apps/api/internal/auth"
	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/coder/websocket"
)

func (h *Hub) AllowsOrigin(origin string) bool {
	if h.origin == "" {
		return false
	}
	if origin == h.origin {
		return true
	}
	base, err1 := url.Parse(h.origin)
	got, err2 := url.Parse(origin)
	if err1 != nil || err2 != nil || base.Scheme != "http" || got.Scheme != "http" {
		return false
	}
	isLoopback := func(host string) bool {
		return strings.EqualFold(host, "localhost") || host == "127.0.0.1" || host == "::1" || host == "[::1]"
	}
	return isLoopback(base.Hostname()) && isLoopback(got.Hostname()) && base.Port() == got.Port() &&
		got.User == nil && got.Path == "" && got.RawQuery == "" && got.Fragment == ""
}

func (h *Hub) originPatterns() []string {
	base, err := url.Parse(h.origin)
	if err == nil && base.Scheme == "http" &&
		(strings.EqualFold(base.Hostname(), "localhost") || base.Hostname() == "127.0.0.1" || base.Hostname() == "::1") {
		port := base.Port()
		if port != "" {
			port = ":" + port
		}
		return []string{"http://localhost" + port, "http://127.0.0.1" + port, "http://[::1]" + port}
	}
	return []string{h.origin}
}

func (h *Hub) Serve(w http.ResponseWriter, r *http.Request, session auth.Session) {
	ctx, cancel := context.WithCancel(h.ctx)
	defer cancel()
	c := &client{
		session: session, cancel: cancel, out: make(chan event, queueSize),
		peer: Peer{ConnectionID: database.NewUUID().String(), UserID: session.User.ID.String(), DisplayName: session.User.DisplayName},
	}
	if !h.add(c) {
		http.Error(w, "Collaboration connection limit reached", http.StatusServiceUnavailable)
		return
	}
	defer h.remove(c)
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: h.originPatterns()})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(maxMessageBytes)
	go h.write(ctx, conn, c)
	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var in message
		decoder := json.NewDecoder(bytes.NewReader(data))
		decoder.DisallowUnknownFields()
		if kind != websocket.MessageText || decoder.Decode(&in) != nil || decoder.Decode(new(json.RawMessage)) != io.EOF {
			h.mu.Lock()
			h.send(c, event{Type: "error", Code: "invalid_message", closeAfter: true})
			h.mu.Unlock()
			<-ctx.Done()
			return
		}
		call, stop := context.WithTimeout(ctx, 2*time.Second)
		h.handle(call, c, in)
		stop()
	}
}

func (h *Hub) write(ctx context.Context, conn *websocket.Conn, c *client) {
	defer c.cancel()
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			ping, cancel := context.WithTimeout(ctx, 5*time.Second)
			err := conn.Ping(ping)
			cancel()
			if err != nil {
				return
			}
		case e := <-c.out:
			data, err := json.Marshal(e)
			if err != nil {
				return
			}
			write, cancel := context.WithTimeout(ctx, 5*time.Second)
			err = conn.Write(write, websocket.MessageText, data)
			cancel()
			if err != nil {
				return
			}
			if e.closeAfter {
				_ = conn.Close(websocket.StatusPolicyViolation, e.Code)
				return
			}
		}
	}
}
