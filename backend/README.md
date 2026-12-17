# TunnelLab AI — Node API

This API runs independently of the website. It does public DNS lookups and performs bounded network diagnostics only after verifying control of the target. It is not a proxy server. GitHub Pages serves the UI, not this API.

## Run it

Use a maintained Node.js release (22 or 24 recommended). If this folder has `server/backend/index.js`, it is the **built API bundle**. From that folder:

```sh
npm ci --omit=dev
test -f .env || cp .env.example .env
npm start
```

If you are in the **source repository** instead, run the following from the repository root:

```sh
npm ci
test -f .env || cp .env.example .env
npm run build:api
npm run start:api
```

The API listens on port `4000` by default and uses a hosting platform's `PORT` environment variable when provided. `npm run dev:api` watches the TypeScript source. Confirm that it works:

```sh
curl -fsS http://localhost:4000/healthz
curl -fsS http://localhost:4000/api/lab/check \
  -H 'Content-Type: application/json' \
  -d '{"hostname":"example.com","port":443,"transport":"https","mode":"dns"}'
```

The first command returns `{"status":"ok"}`. The second is DNS-only: a resolved name is not evidence of TCP, TLS, CONNECT, or WebSocket support.

## Connect GitHub Pages

1. Run this API on a host that supports Node and the outbound TCP connections needed by Host Checker. Expose it through an **HTTPS** endpoint such as `https://api.your-domain.com`. The Node server speaks HTTP behind your platform or reverse proxy; the host terminates TLS.
2. On the **backend**, set `TUNNELLAB_PAGES_ORIGIN=https://your-account.github.io` (or your Pages custom domain). Use just the origin, not the `/your-repository` path. Add other origins only if needed, separated by commas.
3. In the GitHub repo under **Settings → Secrets and variables → Actions → Variables**, set `TUNNELLAB_API_ORIGIN=https://api.your-domain.com`. Under **Settings → Pages**, select **GitHub Actions**. Run the included Pages workflow. The API origin is compiled into the frontend, so rebuild when it changes. Only the public URL goes in this variable; keep every secret on the server.

If you use the earlier downloaded frontend, the same API origin and rebuild steps apply. The server accepts both `host` and `hostname` request contracts. Run a fresh check before requesting optional server AI for a report signed by an earlier backend.

### Optional container (from the source repository root)

```sh
docker build -f backend/Dockerfile -t tunnellab-api .
docker run --rm --env-file .env -p 4000:4000 tunnellab-api
```

The release build does not need Next.js, a database, Supabase, or an AI key at runtime. Hosting, optional provider usage, or a shared rate-limit store may have their own charges.

## API endpoints

| Endpoint | JSON input | Purpose |
| --- | --- | --- |
| `GET /healthz` | — | Process health; does not call external services. |
| `POST /api/lab/status` | `{}` | Whether optional server AI is configured. |
| `POST /api/lab/ip` | `ip` | Single public IPv4 or IPv6: PTR, public CT and the optional IPv4-only passive DNS index. |
| `POST /api/lab/domain` | `domain` | Public A/AAAA/CNAME/NS/MX records, logged certificates and subdomains when available. |
| `POST /api/lab/challenge` | scope + `authorized: true` | Issues a 15-minute token for an endpoint you control. |
| `POST /api/lab/check` | scope + `mode: "dns"` or `"active"` | DNS-only, or authorized TCP/HTTP/TLS with optional CONNECT and WebSocket handshake checks. |
| `POST /api/lab/analyze` | `report`, `signature`, `focus` | Optional ordering of vetted next steps using a server-signed result. Focus: `summary`, `failure`, or `next`. |

A scope contains one `hostname`, one `port` (`80`, `443`, `3128`, `8080`, `8443`), `transport` (`http` or `https`), optional `path` (default `/`), and optional boolean `connect` and `websocket` (both default `false`). For active checks only, add `authorized: true` and `proof` from the challenge. Publish the exact token at the challenge URL on your target as `text/plain`, served over certificate-valid HTTPS on port 443 without a redirect. Remove it after testing. Challenge scope changes require a new token. A check can return HTTP 200 with individual checks skipped or failed; inspect the report, not just the API HTTP status.

The API accepts one uncompressed JSON object per request. Errors are JSON (`{"error":"..."}`); a `429` includes `Retry-After`. An unset `OPENAI_API_KEY` leaves all core endpoints available. The UI's local analyzer does not call the AI endpoint. Passive data can be limited or unavailable; CT records do not prove present-day DNS, TLS, ownership, or proxy capability.

## Operating notes

- Set a stable random `TUNNELLAB_SIGNING_SECRET` of at least 32 characters on public deployments. Replicas must use the same key; changing it invalidates previous tokens and signed reports. For a single local process without a secret, the key is ephemeral.
- For a public API, set `TUNNELLAB_ACTIVE_HOSTS` to the exact hostnames you allow, or set `TUNNELLAB_DISABLE_ACTIVE=1` for discovery and DNS-only use. The allowlist does not replace HTTPS proof or permission for CONNECT/WebSocket. Test only endpoints and methods you own or are authorized to test. Ownership of a DNS name is not permission to test unrelated services on shared infrastructure.
- Private/reserved addresses and unsafe scopes are rejected. Both DNS families are vetted before dialing one pinned address for proof and tests. No redirects, tunneling of user traffic, arbitrary request headers, batches, or credentials are supported by Host Checker.
- The per-process limiter tracks the socket peer by default, with global and per-action ceilings. If a trusted ingress must pass IPs, set `TUNNELLAB_TRUSTED_IP_HEADER` only when it always overwrites that header and clients cannot bypass the ingress. CORS is a browser policy, not authentication. Use ingress controls if API access must be private.
- Use the shared limiter (`TUNNELLAB_REDIS_URL` and `TUNNELLAB_REDIS_TOKEN`) for multiple instances; it fails closed if configured but unavailable. Active concurrency limits and short-lived passive source caches are per-process.
- No history database or proxy credentials are stored by this service. History stays in the user's browser. Optional AI receives diagnostic statuses and vetted action IDs, not hostnames, IPs, raw payloads, or credentials.
