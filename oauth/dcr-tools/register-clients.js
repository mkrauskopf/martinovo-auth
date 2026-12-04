/**
 * DCR registration script — registers N clients via Dynamic Client Registration (RFC 7591).
 *
 * Usage:
 *   node dcr-tools/register-clients.js -n <count>
 *
 * Clients are registered sequentially. Each gets a unique `client_name` and `redirect_uris`
 * derived from the run ID (start timestamp) and its 1-based index. Every successful registration
 * response is appended to `runs/<runId>.jsonl`. The first failure stops the run (exit code 1).
 */

require('dotenv').config({ path: __dirname + '/.env' })
require('../init')

const fs = require('node:fs')
const path = require('node:path')
const { parseArgs } = require('node:util')
const { discover, issuerToDiscoveryURL } = require('../lib/discovery')
const { BRIGHT_GREEN, BRIGHT_YELLOW, BOLD, RESET } = require('../colors')

const REQUEST_TIMEOUT_MS = 10_000
const DEFAULT_SCOPE = 'read:languages'
const RUNS_DIR = path.join(__dirname, 'runs')

const BASE_CLIENT_METADATA = {
  grant_types: ['authorization_code'],
  response_types: ['code'],
  scope: process.env.OAUTH2_SCOPE || DEFAULT_SCOPE,
  token_endpoint_auth_method: 'none',
}

function usageAndExit(message) {
  if (message) console.error(`❌ ${message}`)
  console.error('Usage: node dcr-tools/register-clients.js -n <count>')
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
  if (!/^\d+$/.test(count) || Number(count) < 1) {
    usageAndExit(`Invalid count "${count}" — must be a positive integer.`)
  }
  return Number(count)
}

function createRunId() {
  // 2026-12-04T14:03:22.123Z → 2026-12-04T14-03-22 (filesystem- and URL-path-safe)
  return new Date().toISOString().slice(0, 19).replaceAll(':', '-')
}

function clientMetadata(runId, index) {
  return {
    ...BASE_CLIENT_METADATA,
    client_name: `Martinovo DCR Client ${runId} #${index}`,
    redirect_uris: [`http://localhost:3005/dcr-tools/${runId}/${index}/callback`],
  }
}

async function register(registrationEndpoint, metadata) {
  let response
  try {
    response = await fetch(registrationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    const reason =
      err.name === 'TimeoutError' ? `timeout after ${REQUEST_TIMEOUT_MS} ms` : err.cause?.code || err.message
    return { ok: false, error: `Network error: ${reason}` }
  }

  const text = await response.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }

  if (!response.ok) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body, null, 2)
    return { ok: false, error: `HTTP ${response.status}: ${detail}` }
  }
  return { ok: true, status: response.status, body }
}

async function main() {
  const count = parseCount()

  console.info(`${BOLD}${BRIGHT_GREEN}`)
  console.info('📋 DCR Registration Script')
  console.info(`==========================${RESET}`)

  const oauthServerInfo = await discover(issuerToDiscoveryURL(process.env.OAUTH2_ISSUER_URL))
  const registrationEndpoint = oauthServerInfo['registration_endpoint']
  if (!registrationEndpoint) {
    console.error('❌ AS discovery metadata does not include a `registration_endpoint`. Cannot register.')
    process.exit(1)
  }

  const runId = createRunId()
  const runFile = path.join(RUNS_DIR, `${runId}.jsonl`)
  const runFileRelative = path.relative(process.cwd(), runFile)
  fs.mkdirSync(RUNS_DIR, { recursive: true })

  console.info(`\nRegistering ${BOLD}${count}${RESET} client(s) — run ID ${BRIGHT_YELLOW}${runId}${RESET}`)
  console.info(`   POST ${registrationEndpoint}\n`)

  for (let index = 1; index <= count; index++) {
    const result = await register(registrationEndpoint, clientMetadata(runId, index))
    const prefix = `[${index}/${count}]`

    if (!result.ok) {
      console.error(`${prefix} ❌ ${result.error}`)
      console.error(`\n❌ Registered ${index - 1} of ${count} before failure.`)
      if (index > 1) console.error(`   Results saved to ${runFileRelative}`)
      process.exit(1)
    }

    fs.appendFileSync(runFile, JSON.stringify({ index, ...result.body }) + '\n')
    console.info(`${prefix} ${result.status} client_id=${BRIGHT_YELLOW}${result.body.client_id}${RESET}`)
  }

  console.info(`\n✅ All ${count} client(s) registered.`)
  console.info(`   Results saved to ${runFileRelative}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
