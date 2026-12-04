# Changelog

## 2026-12-04

- CIMD probe script (`oauth/cimd-tools/probe-clients.js`) — checks that the AS accepts CIMD clients. The clients
  are static metadata documents (`oauth/cimd-tools/clients/<NN>.json`) served from GitHub. AS validates a CIMD
  document only after login, so each client runs a real Authorization Code + PKCE flow: the script opens the
  browser and catches the callback on the port. Outcomes with decoded AT claims are appended to
  `oauth/cimd-tools/runs/<runId>.jsonl` (git-ignored).
- DCR registration script (`oauth/dcr-tools/register-clients.js`) — registers `-n <count>` clients sequentially
  via Dynamic Client Registration (RFC 7591). Full registration responses are appended to
  `oauth/dcr-tools/runs/<runId>.jsonl` (git-ignored).

## 2026-11-26

- Node.js version pinned via `oauth/.nvmrc` (Node 26, the current LTS) for reproducible environments with `nvm use`.

## 2026-05-14

- DCR CLI client (`favorites-linguist/`) — demonstrates Dynamic Client Registration (RFC 7591). On first run the
  client POSTs its own metadata to the AS's `registration_endpoint` and receives a `client_id` at runtime. The
  registration response is persisted to `dcr-registration.json` and reused on subsequent runs; delete the file to
  re-register. The client then runs the standard Authorization Code + PKCE flow and calls the Languages RS.
- `.gitignore` updated to exclude `dcr-registration.json` across all directories.
- `oauth/README.md` updated with architecture diagram additions and a CIMD vs DCR comparison section.

## 2026-03-20

- Token Narrowing via Refresh Token (RFC 8707): the Favorites App no longer sends a multi-audience Access Token
  to Resource Servers. After the Authorization Code exchange, it immediately uses the Refresh Token to obtain
  two dedicated, single-audience Access Tokens — one for Colors RS and one for Languages RS.
- Refresh Token grant type support in the shared access-token library.
- Removed `read:libraries` and `read:personalities` from the client's requested scopes (those are RS-to-RS scopes,
  not client scopes).
- Research docs: Token Narrowing (when and how to enforce single-audience ATs) and Refresh Token Rotation
  (one-time vs reusable RTs, OAuth 2.1 defaults).

## 2026-03-19

- Personalities Resource Server (port 3004) — a protected API for famous-people data per language, with per-user
  filtering.
- Token Exchange grant type (RFC 8693) support in the shared access-token library.
- Languages RS calls Personalities RS via Token Exchange, preserving the user's identity (`sub`) through the
  RS-to-RS call — unlike the Libraries RS call which uses Client Credentials (no user context).
- Favorites App shows both libraries and personalities when clicking a language tile.
- Standalone Token Exchange grant script for CLI testing.

## 2026-03-18

- Mandatory audience (`aud`) validation in all Resource Servers. Each RS requires `OAUTH2_AUDIENCE` and rejects
  tokens not intended for it, preventing token confusion attacks.
- Replace hardcoded `resource` parameter in authorize and token requests with caller-provided values (RFC 8707),
  supporting multiple audiences for tokens targeting more than one RS.
- Per-user language filtering in the Languages Resource Server.
- Architecture diagram and documentation for the OAuth playground.

## 2026-03-17

- Libraries Resource Server (port 3003) — a protected API for library data.
- Languages RS fetches libraries from Libraries RS using the Client Credentials grant (machine-to-machine).
- Libraries section integrated into the Favorites App dashboard.

## 2026-03-12

- Languages Resource Server (port 3002) — a protected API for programming language data.
- Favorites App displays favorite languages alongside colors.

## 2026-03-11

- Initial OAuth playground setup.
- Colors Resource Server (port 3001) — a protected API for color data.
- Favorites App (port 3000) — OAuth client using Authorization Code + PKCE flow.
- Shared libraries for OAuth discovery, authorization, access tokens, and JWT parsing.
- PKCE generator utility.
- Client Credentials and Authorization Code grant examples.
