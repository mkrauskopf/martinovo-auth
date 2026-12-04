/**
 * CIMD probe script — checks that the AS accepts each of the static CIMD clients in `clients/<NN>.json`
 * (`01`–`10`; Client ID Metadata Document).
 *
 * Usage:
 *   node cimd-tools/probe-clients.js -n <count>     (1–10)
 *
 * CIMD has no registration step, and Duo validates the document only after the user logs in — so each client is
 * probed with a real Authorization Code + PKCE flow: the script opens the authorize URL in the browser, catches
 * the redirect on `localhost:3005`, and exchanges the code for an Access Token. Clients are probed sequentially;
 * the browser's AS session is reused, so only the first one usually needs a full login.
 *
 * Every outcome is appended to `runs/<runId>.jsonl`. The first failure stops the run (exit code 1).
 *
 * The documents are served from GitHub (`raw.githubusercontent.com`), so they must be pushed to `main` first.
 */

require('dotenv').config({ path: __dirname + '/.env' })
require('../init')

const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFile } = require('node:child_process')
const { parseArgs } = require('node:util')
const { discover, issuerToDiscoveryURL } = require('../lib/discovery')
const { constructAuthorizeURL } = require('../lib/authorize')
const { requireAccessToken, GrantType } = require('../lib/access-token')
const { parseJwt } = require('../lib/jwt')
const { generatePKCE } = require('../pkce')
const { BRIGHT_CYAN, BRIGHT_YELLOW, BOLD, RESET } = require('../colors')

const MAX_CLIENTS = 10
const CALLBACK_PORT = 3005
const CALLBACK_TIMEOUT_MS = 3 * 60_000
const CLIENTS_DIR = path.join(__dirname, 'clients')
const RUNS_DIR = path.join(__dirname, 'runs')

function usageAndExit(message) {
  if (message) console.error(`❌ ${message}`)
  console.error(`Usage: node cimd-tools/probe-clients.js -n <count>   (1–${MAX_CLIENTS})`)
  process.exit(1)
}

function parseCount() {
  let count
  try {
    count = parseArgs({ options: { count: { type: 'string', short: 'n' } } }).values.count
  } catch (err) {
    usageAndExit(err.message)
  }
  if (count === undefined) usageAndExit('Missing -n <count>.')
  if (!/^\d+$/.test(count) || Number(count) < 1 || Number(count) > MAX_CLIENTS) {
    usageAndExit(`Invalid count "${count}" — must be an integer from 1 to ${MAX_CLIENTS}.`)
  }
  return Number(count)
}

function createRunId() {
  // 2026-12-04T14:03:22.123Z → 2026-12-04T14-03-22 (filesystem-safe)
  return new Date().toISOString().slice(0, 19).replaceAll(':', '-')
}

function loadClient(index) {
  return JSON.parse(fs.readFileSync(path.join(CLIENTS_DIR, `${String(index).padStart(2, '0')}.json`), 'utf8'))
}

/**
 * Single callback listener for the whole run. `waitForCallback(pathname)` resolves with the callback's query
 * parameters once the browser hits that path, or rejects after the timeout.
 */
function startCallbackServer() {
  let pending = null // { pathname, resolve }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${CALLBACK_PORT}`)
    if (!pending || url.pathname !== pending.pathname) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not the callback this probe is waiting for.')
      return
    }
    const params = Object.fromEntries(url.searchParams)
    const text = params.error
      ? `❌ ${params.error}: ${params.error_description || ''}`
      : '✅ Code received — you can close this tab.'
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text)
    pending.resolve(params)
    pending = null
  })

  const ready = new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(CALLBACK_PORT, 'localhost', resolve)
  })

  function waitForCallback(pathname) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending = null
        reject(new Error(`no callback within ${CALLBACK_TIMEOUT_MS / 1000} s`))
      }, CALLBACK_TIMEOUT_MS)
      pending = {
        pathname,
        resolve: (params) => {
          clearTimeout(timer)
          resolve(params)
        },
      }
    })
  }

  return { ready, waitForCallback, close: () => server.close() }
}

async function probe({ oauthServerInfo, callbackServer, client }) {
  const redirectURI = client.redirect_uris[0]
  const { codeVerifier, codeChallenge } = generatePKCE()
  const state = crypto.randomBytes(16).toString('base64url')

  const authorizeURL = constructAuthorizeURL({
    authorizationEndpoint: oauthServerInfo['authorization_endpoint'],
    clientId: client.client_id,
    redirectURI,
    resource: process.env.OAUTH2_RESOURCE,
    scope: client.scope,
    withPKCE: true,
    codeChallenge,
    state,
  })

  const callback = callbackServer.waitForCallback(new URL(redirectURI).pathname)
  console.info(`   Opening browser — if nothing opens, visit:\n   ${BRIGHT_CYAN}${authorizeURL}${RESET}`)
  execFile('open', [authorizeURL], (err) => err && console.warn(`   Could not open browser: ${err.message}`))

  let params
  try {
    params = await callback
  } catch (err) {
    return { ok: false, error: err.message }
  }
  if (params.error) return { ok: false, error: `${params.error}: ${params.error_description || ''}`.trim() }
  if (params.state !== state) return { ok: false, error: 'state mismatch in callback' }
  if (!params.code) return { ok: false, error: 'callback without code' }

  const tokenData = await requireAccessToken({
    tokenEndpoint: oauthServerInfo['token_endpoint'],
    grantType: GrantType.AUTHORIZATION_CODE,
    authorizationCode: params.code,
    clientId: client.client_id,
    redirectURI,
    withPKCE: true,
    codeVerifier,
    resource: process.env.OAUTH2_RESOURCE,
  })
  if (!tokenData?.access_token) {
    const reason = tokenData ? `${tokenData.error}: ${tokenData.error_description || ''}`.trim() : 'network error'
    return { ok: false, error: `token request failed — ${reason}` }
  }

  const { sub, client_id, aud, scope } = parseJwt(tokenData.access_token).payload
  return { ok: true, claims: { sub, client_id, aud, scope } }
}

async function main() {
  const count = parseCount()

  console.info(`${BOLD}${BRIGHT_CYAN}`)
  console.info('🔎 CIMD Probe Script')
  console.info(`====================${RESET}`)

  const oauthServerInfo = await discover(issuerToDiscoveryURL(process.env.OAUTH2_ISSUER_URL))

  const callbackServer = startCallbackServer()
  try {
    await callbackServer.ready
  } catch (err) {
    console.error(`❌ Cannot listen on localhost:${CALLBACK_PORT} — ${err.code || err.message}`)
    process.exit(1)
  }

  const runId = createRunId()
  const runFile = path.join(RUNS_DIR, `${runId}.jsonl`)
  const runFileRelative = path.relative(process.cwd(), runFile)
  fs.mkdirSync(RUNS_DIR, { recursive: true })

  console.info(`\nProbing ${BOLD}${count}${RESET} CIMD client(s) — run ID ${BRIGHT_YELLOW}${runId}${RESET}`)

  for (let index = 1; index <= count; index++) {
    const client = loadClient(index)
    const prefix = `[${index}/${count}]`
    console.info(`\n${prefix} ${BOLD}${client.client_name}${RESET}`)
    console.info(`   client_id=${BRIGHT_YELLOW}${client.client_id}${RESET}`)

    const result = await probe({ oauthServerInfo, callbackServer, client })
    const outcome = result.ok ? 'ok' : result.error
    fs.appendFileSync(runFile, JSON.stringify({ index, client_id: client.client_id, outcome, ...result.claims }) + '\n')

    if (!result.ok) {
      console.error(`${prefix} ❌ ${result.error}`)
      console.error(`\n❌ ${index - 1} of ${count} client(s) accepted before failure.`)
      console.error(`   Results saved to ${runFileRelative}`)
      process.exit(1)
    }
    console.info(`${prefix} ✅ AT issued — sub=${result.claims.sub} client_id=${result.claims.client_id}`)
  }

  callbackServer.close()
  console.info(`\n✅ All ${count} client(s) accepted.`)
  console.info(`   Results saved to ${runFileRelative}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
