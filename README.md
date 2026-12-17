# TunnelLab AI

**Discover. Analyse. Generate. Test.** An Android-first workspace for public network discovery, authorized diagnostics, and manual tunnel settings.

## Run the combined app locally

```sh
npm ci
npm run dev
```

Open `http://localhost:3000`. The Next.js API and the standalone API use the same diagnostic code.

## GitHub Pages frontend + standalone Node backend

GitHub Pages can host the frontend only. Run the API separately with `npm run build:api` and `npm run start:api` (port `4000` by default), or use the compiled API bundle. See the [Node API guide](backend/README.md) for environment variables, deployment steps, routes, and container instructions. No Supabase project is needed for browser-local history.

After setting the two origins described in the guide, the Pages workflow builds and publishes `out/`. To build manually:

```sh
NEXT_PUBLIC_TUNNELLAB_BASE_PATH=/your-repository \
NEXT_PUBLIC_TUNNELLAB_API_ORIGIN=https://api.your-domain.com \
  npm run build:pages
```

Leave the base path empty for a site at the domain root. Without an API origin, the export explicitly marks network tools as unavailable; offline tools still work. This repository does not provision hosting or publish automatically without a configured GitHub repository and workflow. The optional AI provider and any external hosting/limiter may have usage costs; no paid service is required to run locally.

## Scope and verification

- A public DNS result is not permission to probe a host. Active checks require a scope-specific proof file and must be limited to endpoints and methods you are authorized to test.
- Manual settings for HX Tunnel, AC Tunnel and APNA Tunnel are not native import files. Syntax and connectivity are reported separately.
- `npm run typecheck` checks the workspace. `npm test` exercises the standalone API, shared guards, and controlled network fixtures. `npx playwright install chromium` followed by `npm run test:pages` checks a temporary Pages export against the separate API (requires OpenSSL and public DNS; it does not publish anything). See the [test report](TEST-REPORT.md) for results.
