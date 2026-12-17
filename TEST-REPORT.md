# TunnelLab AI — Node backend verification

**Build status:** the standalone API and the combined Next.js server both built and ran. There was no public deployment. Tests used Node 20.20.2. The browser split used a local HTTPS ingress for the API and a separate static frontend origin at `/tunnellab-ai/`.

| Check | Result | What was verified |
| --- | --- | --- |
| `npm run typecheck` | Passed | TypeScript for the app, backend and test suites. |
| `npm run build:api` | Passed | Runtime bundle compiles separately; a clean install of that bundle pulled only `ipaddr.js`. `/healthz` and `/api/lab/status` succeeded without Next.js. |
| `npm run build` | Passed | Next.js production build; the combined production server returned `/api/lab/status` and a signed DNS-only result. |
| `npm test` | **24 passed** | Both wire contracts; CORS; JSON limits and deadlines; rate limits; blocked destinations and mixed DNS; scoped tokens; proof gating; fixture TCP, HTTP, TLS, CONNECT and WebSocket responses; provider and AI fallback behavior. |
| `npm run test:pages` | **4 passed** | Actual Pages export and standalone API; real cross-origin browser requests; desktop 1440×900 and Android-emulated 390×844. |
| Earlier downloadable frontend | **4 passed** | Rebuilt from the preserved earlier source, using the new standalone API. Same split integration tests at both viewport sizes. |

## Live data smoke

- `example.com` Host Checker DNS-only: four public addresses, DNS available, five active checks **Not tested**. Both frontend contracts returned the expected status and address fields.
- `example.com` Domain Explorer: 2 A, 2 AAAA, 0 CNAME, 2 NS, 1 MX; 6 logged certificates and 1 concrete subdomain were returned. Certificate logs are not a live TLS test.
- `1.1.1.1` and `2606:4700:4700::1111`: PTR `one.one.one.one` on both. The exact-IP CT source was unavailable in this smoke run; the passive provider added historical IPv4 matches and was limited to IPv4. No proxy capabilities were inferred.
- Browser smoke: took DNS results through the no-key analyzer and browser history; the active check button stayed disabled without proof. Domain and IP tools rendered the data returned by the service.

## Limits of this verification

- Public discovery used actual upstream data. Active diagnostics used controlled fixtures, including test TLS certificates and a mocked proof HTTP response with pinned-address assertions. No public endpoint was probed in active mode. A deployment owner should run a proof-to-probe test on a host they control after enabling active checks.
- Optional OpenAI prioritization and the shared Redis limiter were exercised through fixtures, not live authenticated accounts. Core checks and local analysis require neither. On the workspace API preview, active checks are deliberately disabled; the released service supports them with HTTPS proof and operator controls.
- Docker instructions are included, but Docker was not available here to build the image. No GitHub repository, Supabase project, or Vercel project was changed. Physical Android devices and app-native import formats were not tested. Existing manual settings remain manual.
