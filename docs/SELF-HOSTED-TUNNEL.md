# Self-hosting through Cloudflare Tunnel

The hosted app can run on a laptop or server. PostgreSQL remains the durable store on that machine; Cloudflare Tunnel only provides a public HTTPS route to the single Go application origin. The browser and AI clients use the same hostname, with MCP at `/mcp`. This setup requires a stable public hostname and a running host, database, worker, and `cloudflared` process.

## Application stack

Set `VISUAL_WORKSPACE_ORIGIN=https://<your-hostname>` and `VISUAL_WORKSPACE_DOMAIN=<your-hostname>` in `.env.production`. Keep the database URL and password in the secret files described in [the production guide](PHASE-8.1-8.2-PRODUCTION.md#4-production-deployment-single-vps). The tunnel overlay disables the direct Caddy service and publishes only the Go app on host loopback:

```sh
docker compose --env-file .env.production -f compose.production.yaml -f compose.tunnel.yaml config --quiet
docker compose --env-file .env.production -f compose.production.yaml -f compose.tunnel.yaml up -d --build --wait
```

`VISUAL_WORKSPACE_TUNNEL_PORT` defaults to `8080`. On the host, make a named Cloudflare Tunnel route for the public hostname with service URL `http://127.0.0.1:8080` (or your chosen port). Set the route's HTTP Host Header to the public hostname so the API's production Host check receives the expected value. Run `cloudflared` on the same host using the token or credentials supplied by Cloudflare. Do not commit those credentials. Cloudflare documents [published application routes](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/), [origin Host headers](https://developers.cloudflare.com/tunnel/reference/origin-parameters/), and [WebSocket support](https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/).

The origin is HTTP only across host loopback. Do not publish its loopback port on a LAN or public interface. PostgreSQL remains on the internal Compose network and has no public production port. The API permits the Compose stack's exact internal `postgres:5432` connection without TLS; any external PostgreSQL connection requires verified TLS or a Unix socket. Cloudflare's public HTTPS address supplies the browser origin used for secure session cookies and WebSocket origin checks.

## Cutover checks

1. Open `https://<your-hostname>/readyz` and sign in at `/`.
2. Create and edit a document; reload and confirm its last acknowledged revision remains.
3. Open the same document in a second browser; confirm live collaboration over WebSocket.
4. Create a scoped agent credential in **AI Integrations**. Call `list_documents`, `get_document`, `get_canvas_render`, then preview and apply a small patch at `https://<your-hostname>/mcp`. Confirm the browser receives the committed change.
5. Stop the tunnel briefly and confirm the editor labels pending changes as unsaved. Restore the tunnel and retry the same mutation. Back up and restore PostgreSQL before treating this deployment as durable.

The tunnel route and a public hostname cannot be verified by the repository's local test stack. Run these checks on the actual Cloudflare route before using it for real data.
