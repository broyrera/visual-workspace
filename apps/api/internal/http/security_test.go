package httpapi

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

func TestProductionHostAndHeaders(t *testing.T) {
	router := Router(func() bool { return true }, Options{
		Origin: "https://workspace.example", ProductionHost: "workspace.example",
	})
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", "http://unrelated.example/readyz", nil))
	if w.Code != http.StatusMisdirectedRequest {
		t.Fatalf("unexpected Host returned %d", w.Code)
	}
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", "http://workspace.example/readyz", nil))
	headers := w.Result().Header
	if w.Code != http.StatusOK || headers.Get("Strict-Transport-Security") == "" ||
		!strings.Contains(headers.Get("Content-Security-Policy"), "wss://workspace.example") ||
		headers.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unexpected status or security headers: %d %v", w.Code, headers)
	}
}

func TestClientAddressTrustsOnlyConfiguredProxy(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "192.0.2.2:12345"
	r.Header.Set("X-Real-IP", "192.0.2.9")
	proxy := netip.MustParseAddr("192.0.2.2")
	if got := clientAddress(r, netip.Addr{}); got != "192.0.2.2" {
		t.Fatalf("trusted forwarding header from untrusted peer: %s", got)
	}
	if got := clientAddress(r, proxy); got != "192.0.2.9" {
		t.Fatalf("did not resolve forwarding IP from trusted socket: %s", got)
	}
	r.Header.Add("X-Real-IP", "192.0.2.8")
	if got := clientAddress(r, proxy); got != "192.0.2.2" {
		t.Fatalf("accepted ambiguous forwarded IP: %s", got)
	}
}
