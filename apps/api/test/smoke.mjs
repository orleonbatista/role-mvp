// Teste de fumaça do backend (CI): sobe contra um servidor já rodando (SQLite ou Postgres) e falha se
// qualquer chamada da jornada (test/parity.mjs) der 5xx, ou se o convite com lista de presença não funcionar.
// Uso: node test/smoke.mjs http://127.0.0.1:8899 [chave-admin]
import { spawnSync } from 'node:child_process'
const BASE = process.argv[2] ?? 'http://127.0.0.1:8787'
const ADMIN = process.argv[3] ?? ''
let fail = 0
const p = spawnSync(process.execPath, [new URL('./parity.mjs', import.meta.url).pathname, BASE, ADMIN], { encoding: 'utf8', timeout: 120_000 })
const lines = (p.stdout ?? '').split('\n').filter((l) => / -> \d{3}$/.test(l))
const bad = lines.filter((l) => / -> 5\d\d$/.test(l))
console.log(`jornada: ${lines.length} chamadas, ${bad.length} com 5xx`)
for (const l of bad) console.log('  5xx:', l)
if (p.status !== 0 || !lines.length) { console.log('parity terminou com erro:', p.status, (p.stderr ?? '').slice(-800)); fail++ }
fail += bad.length

// convite com lista de presença
const tok = {}
async function c(who, m, path, b) {
  const h = { 'content-type': 'application/json', 'x-device': who, origin: 'http://localhost:5173' }
  if (tok[who]) h['x-session'] = tok[who]
  const r = await fetch(BASE + path, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined })
  return { s: r.status, j: await r.json().catch(() => null) }
}
const check = (ok, msg) => { console.log(`${ok ? 'ok ' : 'ERRO'} ${msg}`); if (!ok) fail++ }
const A = `smoke-own-${Date.now().toString(36)}`, G = `smoke-gst-${Date.now().toString(36)}`
for (const d of [A, G]) tok[d] = (await c(d, 'POST', '/api/session/start')).j?.token
await c(A, 'POST', '/api/me', { consentAt: 1, profile: { name: 'E2E Smoke', hue: 10 } })
const cr = await c(A, 'POST', '/api/party', { title: 'Smoke', when: 'sáb', where: 'Bar', hue: 10 })
check(cr.s === 200 && /^k-/.test(cr.j?.id ?? ''), 'cria convite')
const id = cr.j?.id
const rv = await c(G, 'POST', `/api/party/${id}/rsvp`, { name: 'Convidado', status: 'vou', plus: 1 })
check(rv.s === 200 && rv.j?.counts?.vou === 2, 'convidado confirma (+1)')
const own = await c(A, 'GET', `/api/party/${id}`)
check(own.j?.mine === true && own.j?.guests?.[0]?.key, 'dono vê a lista com chave')
const rm = await c(A, 'POST', `/api/party/${id}/remove`, { key: own.j?.guests?.[0]?.key })
check(rm.j?.counts?.vou === 0, 'dono tira convidado')
const mine = await c(A, 'GET', '/api/party/mine')
check(Array.isArray(mine.j) && mine.j.some((x) => x.id === id), 'lista "seus convites"')
for (const d of [A, G]) await c(d, 'POST', '/api/me/delete', {})

console.log(fail ? `FALHOU (${fail})` : 'tudo ok')
process.exit(fail ? 1 : 0)
