# The OAuth Playground

Playground for all kinds of OAuth specifications.

## What's Inside

This directory contains a working OAuth demo with multiple cooperating services:

- **`favorites-app/`** — Client application (`:3000`) that users interact with. Authenticates via Authorization
  Code + PKCE flow and displays the user's favorite colors, languages, and libraries.
- **`favorites-analyzer/`** — CLI client demonstrating **CIMD** (Client ID Metadata Document,
  `draft-ietf-oauth-client-id-metadata-document`). The `client_id` is the public URL of a hosted JSON document;
  no registration step needed. Calls the Colors RS.
- **`favorites-linguist/`** — CLI client demonstrating **DCR** (Dynamic Client Registration, RFC 7591). Registers
  itself with the AS at runtime and receives a `client_id`. Calls the Languages RS.
- **`colors-resource/`** — Resource server (`:3001`) serving color data, protected by `read:colors` scope.
- **`languages-resource/`** — Resource server (`:3002`) serving per-user language data, protected by
  `read:languages` scope. Filters results based on the JWT `sub` claim.
- **`libraries-resource/`** — Resource server (`:3003`) serving library data, called by the Programming Languages RS
  using a Client Credentials grant (machine-to-machine).
- **`personalities-resource/`** — Resource server (`:3004`) serving famous-people data per language, called by
  the Languages RS using a Token Exchange grant (RFC 8693). Unlike Libraries RS, the user's identity (`sub`)
  is preserved through the exchange, enabling per-user filtering.
- **`start-servers.js`** — Starts all four resource servers and the client app together.

## Running

Install dependencies and start all servers with a single command:

```bash
nvm use
npm ci
node start-servers.js
```

This launches the Favorites App and all three resource servers. Once running,
visit [http://localhost:3000/login](http://localhost:3000/login) to authenticate. After logging in, you will be
redirected to the [dashboard](http://localhost:3000/dashboard), which displays your favorites.

Press `Ctrl+C` to stop all servers.

## Architecture

```mermaid
graph TB
    User([User / Browser])

    subgraph "Client Application"
        FA["Favorites App<br/>:3000"]
    end

    subgraph "Authorization Server"
        AS["Auth Server<br/>"]
    end

    subgraph "Resource Servers"
        CR["Colors RS<br/>:3001"]
        LR["Programming<br/>Languages RS<br/>:3002"]
        BR["Libraries RS<br/>:3003"]
        PR["Personalities RS<br/>:3004"]
    end

    User -- "1. login redirect" --> AS
    AS -- "2. authorization code<br/>(redirect back)" --> User
    User -- "3. code delivered<br/>via redirect" --> FA
    FA -- "4. exchange code for token<br/>(Authorization Code + PKCE)" --> AS
    FA -. "5. narrow via Refresh Token<br/>(RFC 8707)" .-> AS

    FA -- "narrowed AT<br/>(read:colors, aud: :3001)" --> CR
    FA -- "narrowed AT<br/>(read:languages, aud: :3002)" --> LR
    FA -- "narrowed AT<br/>(on tile click)" --> LR

    LR -- "client credentials token<br/>(read:libraries)" --> BR
    LR -. "obtains CC token" .-> AS

    LR -- "exchanged token<br/>(read:personalities)" --> PR
    LR -. "token exchange<br/>(RFC 8693)" .-> AS
```

## Token Narrowing (RFC 8707)

The Favorites App requests authorization for both Colors RS and Languages RS in the initial Authorization Code
flow (two `resource` parameter values). However, using a single multi-audience Access Token to call multiple
Resource Servers is a security risk: if one RS leaks the token, it can be replayed against the other.

To follow the **principle of least privilege**, the app immediately uses the Refresh Token to obtain two
**dedicated, single-audience Access Tokens** — one per RS:

- `read:colors` scoped to `http://localhost:3001` (Colors RS)
- `read:languages` scoped to `http://localhost:3002` (Languages RS)

Each RS then receives only a token intended exclusively for it. See [token-narrowing.md](docs/token-narrowing.md)
for a deeper discussion of which OAuth party is responsible for enforcing this.

## Per-User Resources

The Languages Resource Server (RS) returns only the languages mapped to the authenticated user. The user is identified
by the `sub` (subject) claim from the JWT access token — a registered claim defined in
[RFC 7519 (JWT)](https://datatracker.ietf.org/doc/html/rfc7519#section-4.1.2), not part of the core
OAuth 2.0 specification itself.

The Personalities RS also filters per user. Because the user does not call Personalities RS directly,
the Languages RS uses [Token Exchange (RFC 8693)](https://datatracker.ietf.org/doc/html/rfc8693) to
obtain a new access token for Personalities RS that preserves the original user's `sub` claim. This
contrasts with the Libraries RS call, which uses Client Credentials (no user context).

This approach works because our authorization server issues JWT access tokens that the RS can decode
locally. With opaque tokens, the RS would need to call the authorization server's
[Token Introspection](https://datatracker.ietf.org/doc/html/rfc7662) endpoint to obtain the `sub`
value — a round-trip our implementation does not currently support.

### Setup

The mapping lives in `languages-resource/user-languages.json` (git-ignored for security — `sub`
values are tied to real user identities). Copy the example file to get started:

```bash
cp languages-resource/user-languages.example.json languages-resource/user-languages.json
```

Then add your user's `sub` value (visible in the Languages RS console log when a token is validated)
and the language IDs you want that user to see:

```json
{
  "<your-sub-value>": [1, 3, 5]
}
```

Language IDs reference the `id` field in `languages-resource/languages.json`. Users not present in
the mapping receive a 403 Forbidden response.

Similarly, copy and configure the personalities mapping:

```bash
cp personalities-resource/user-personalities.example.json personalities-resource/user-personalities.json
```

Map your `sub` to the person names you want to see (names must match `personalities.json` exactly):

```json
{
  "<your-sub-value>": ["Brendan Eich", "Guido van Rossum", "Rob Pike"]
}
```

## CLI Clients: CIMD vs DCR

Two standalone CLI clients demonstrate different approaches to establishing a `client_id`.

### CIMD Client (`favorites-analyzer/`)

The `client_id` is the **public URL** of a JSON metadata document (`cimd.json`) hosted on GitHub.
No registration step: the AS fetches the document and uses it directly. The client is pre-configured and
immutable — anyone with the URL can inspect its metadata.

Run it:

```bash
node favorites-analyzer/cimd-client.js
```

### DCR Client (`favorites-linguist/`)

The client has **no pre-configured `client_id`**. On first run it POSTs its own metadata to the AS's
`registration_endpoint` (RFC 7591), and the AS responds with a freshly issued `client_id`. The response is
saved to `favorites-linguist/dcr-registration.json` and reused on subsequent runs. Delete that file to
trigger a new registration.

Run it:

```bash
node favorites-linguist/dcr-client.js
```

Both clients are **public clients** (PKCE, `token_endpoint_auth_method=none`, no client secret). The only
meaningful difference is the bootstrap: CIMD uses a document, DCR uses a runtime registration round-trip.

## DCR Registration Script

`dcr-tools/register-clients.js` registers a given number of DCR clients with the AS, sequentially.

Each client gets:

- a unique name (`Martinovo DCR Client <runId> #<i>`)
- redirect URI (`http://localhost:3005/dcr-tools/<runId>/<i>/callback`)

All of them share the same scope. The run ID is the start timestamp.

Create `dcr-tools/.env` with `OAUTH2_ISSUER_URL` and, optionally, `OAUTH2_SCOPE` (defaults to `read:languages`),
then run:

```bash
node dcr-tools/register-clients.js -n 50
```

Each registration response is appended to `dcr-tools/runs/<runId>.jsonl` (git-ignored). The script fails fast
on the first failed registration.

## CIMD Probe Script

`cimd-tools/probe-clients.js` checks that the AS accepts CIMD clients.

The clients are static documents in `cimd-tools/clients/<NN>.json` (`01`–`10`), served from GitHub
(`raw.githubusercontent.com/.../refs/heads/main/oauth/cimd-tools/clients/<NN>.json`), so they must be pushed to
`main` first. Each client has:

- a unique name (`Martinovo CIMD Client #<NN>`)
- redirect URI (`http://localhost:3005/cimd-tools/<NN>/callback`)
- scope `read:colors`

CIMD has no registration step, and AS shall validate the document only after the user logs in. So each client
goes through a real Authorization Code + PKCE flow: the script opens the authorize URL in the browser, catches
the callback on the port, and exchanges the code for an AT. The browser's AS session is reused, so usually only
the first client needs a full login.

Create `cimd-tools/.env` (see `cimd-tools/.env.example`), then run:

```bash
node cimd-tools/probe-clients.js -n 10
```

Each outcome (with decoded AT claims, never the raw token) is appended to `cimd-tools/runs/<runId>.jsonl`
(git-ignored). The script fails fast on the first failure.

