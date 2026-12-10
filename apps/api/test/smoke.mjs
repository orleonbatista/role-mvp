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

// backlog N13/N3/N4/N5/N16/N1: não topo, disponibilidade, gostos, check-in, voz e rolês da semana
{
  const B = `smoke-bkl-${Date.now().toString(36)}`, V = `smoke-vot-${Date.now().toString(36)}`
  for (const d of [B, V]) tok[d] = (await c(d, 'POST', '/api/session/start')).j?.token
  await c(B, 'POST', '/api/me', { consentAt: 1, profile: { name: 'E2E Autora', hue: 10, niches: ['jazz', 'drinks'] } })
  await c(V, 'POST', '/api/me', { consentAt: 1, profile: { name: 'E2E Voto', hue: 20, niches: ['boteco'] } })
  const rid = `r-smk${Date.now().toString(36)}`
  const cr2 = await c(B, 'POST', '/api/requests', { id: rid, text: 'bar com jazz', criteria: { groupSize: 4, niches: ['jazz'], vibes: [], tags: [], unmet: [] }, optionIds: ['jazz-laje', 'bar-um'], times: [], author: { name: 'E2E Autora', hue: 10 }, createdAt: Date.now() })
  check(cr2.s === 200, 'cria votação')
  const ap = await c(V, 'POST', `/api/requests/${rid}/approve`, { placeId: 'jazz-laje', val: -1, voter: 'E2E Voto' })
  check(ap.s === 200, '"não topo" registrado')
  check((await c(V, 'POST', `/api/requests/${rid}/approve`, { placeId: 'fora-da-lista', val: -1 })).s === 409, '"não topo" só em opção da votação')
  const av = await c(V, 'POST', `/api/requests/${rid}/avail`, { days: ['2026-12-12', '2026-12-13'], voter: 'E2E Voto' })
  check(av.s === 200, 'dias livres registrados')
  const st = await c(B, 'GET', `/api/requests/${rid}`)
  check(st.j?.approvals?.some((x) => x.placeId === 'jazz-laje' && x.val === -1), 'estado traz "não topo"')
  check(st.j?.avail?.[0]?.days?.length === 2, 'estado traz disponibilidade')
  check(Array.isArray(st.j?.tastes) && st.j.tastes.length === 2, 'estado traz gostos anônimos da turma')
  const ck = await c(V, 'POST', '/api/checkins', { placeId: 'jazz-laje', name: 'Jazz na Laje' })
  check(ck.s === 200, 'check-in')
  const cks = await c(B, 'GET', '/api/places/jazz-laje/checkins')
  check(cks.j?.n >= 1, 'contagem de check-in')
  check((await c(V, 'POST', '/api/places/jazz-laje/voice', { text: 'Texto de teste com mais de vinte letras' })).s === 403, 'voz só pra curador')
  const wk = await c(B, 'GET', '/api/weekly')
  check(wk.s === 200 && Array.isArray(wk.j?.items), 'rolês da semana (leitura)')
  check((await c(B, 'GET', '/api/menus/index')).s === 200, 'índice de cardápios')
  check((await c(B, 'GET', '/api/anchors')).s === 200, 'curadores-âncora')
  await c(B, 'POST', `/api/requests/${rid}/delete`, {})
  for (const d of [B, V]) await c(d, 'POST', '/api/me/delete', {})
}

// foto do Google compartilhada: nome com referência longa (como a Places API manda) é aceito; lixo continua recusado
{
  const D = `smoke-gph-${Date.now().toString(36)}`
  tok[D] = (await c(D, 'POST', '/api/session/start')).j?.token
  const longo = `places/ChIJsmoke${'x'.repeat(12)}/photos/${'A1b2_-'.repeat(130)}`
  check((await c(D, 'GET', `/api/gphoto?n=${encodeURIComponent(longo)}`)).s === 404, 'foto do Google: nome longo aceito (ainda não guardada)')
  check((await c(D, 'GET', '/api/gphoto?n=../etc/passwd')).s === 400, 'foto do Google: nome inválido recusado')
  await c(D, 'POST', '/api/me/delete', {})
}

console.log(fail ? `FALHOU (${fail})` : 'tudo ok')
process.exit(fail ? 1 : 0)
