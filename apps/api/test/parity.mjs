// Roda a mesma jornada contra um backend (URL base) e imprime status + corpo normalizado (ids/datas mascarados).
// Uso: node test/parity.mjs http://127.0.0.1:8801 > a.txt ; node test/parity.mjs http://127.0.0.1:8802 > b.txt ; diff a.txt b.txt
const BASE = process.argv[2] ?? 'http://127.0.0.1:8787'
const ADMIN = process.argv[3] ?? ''
const A = 'parity-dev-aaaa', B = 'parity-dev-bbbb'
const tok = {}
const RID = 'r-parity1'
const jpeg = (n) => 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]).toString('base64')

function mask(v, k = '') {
  if (Array.isArray(v)) return v.map((x) => mask(x))
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((key) => [key, mask(v[key], key)]))
  if (typeof v === 'number' && v > 1e11) return '<ts>'
  if (typeof v === 'string' && /^(ph|pp|rs|ls|l|m|c|f|t|u|d|g?m|msg|nt|rv|gm|ev)-[a-z0-9]{5,}$/.test(v) && v !== RID) return '<id>'
  if (typeof v === 'string' && k === 'token') return '<tok>'
  if (typeof v === 'string' && /^\/media\//.test(v)) return v.replace(/[a-f0-9]{12}|u-[a-f0-9]{16}/g, '<id>')
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v)) return '<iso>'
  return v
}
let last
async function call(who, method, path, body, extra = {}) {
  const h = { 'content-type': 'application/json', 'x-device': who, origin: 'http://localhost:5173', ...extra }
  if (tok[who]) h['x-session'] = tok[who]
  const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined })
  const type = r.headers.get('content-type') ?? ''
  const out = type.includes('json') ? await r.json() : type.startsWith('image/') ? `<${type} ${(await r.arrayBuffer()).byteLength}b>` : (await r.text()).slice(0, 80)
  last = out
  console.log(`${method} ${path.replace(/[a-f0-9]{12}|t-[a-z0-9]{10}|u-[a-f0-9]{16}/g, '<id>')} [${who === A ? 'A' : who === B ? 'B' : who}] -> ${r.status}`)
  console.log('   ' + JSON.stringify(mask(out)))
  return out
}

tok[A] = (await call(A, 'POST', '/api/session/start')).token
tok[B] = (await call(B, 'POST', '/api/session/start')).token
await call(A, 'POST', '/api/session/start')
await call(A, 'GET', '/api/health')
await call(A, 'POST', '/api/me', { consentAt: 1, profile: { name: 'Ana Paridade', handle: 'ana_par', hue: 10, hood: 'Pinheiros', niches: [], vibes: ['chill'], home: { lat: -23.56, lng: -46.69, label: 'casa' } } })
await call(B, 'POST', '/api/me', { consentAt: 1, profile: { name: 'Beto Paridade', hue: 200 } })
await call(A, 'POST', '/api/me/handle', { handle: 'ana_par' })
const me = await call(A, 'GET', '/api/me')
await call(A, 'POST', '/api/requests', { id: RID, text: '[E2E] bar amanhã', optionIds: ['jazz-laje', 'g-ChIJabc12345'], times: ['20:00', '21:00'], author: { name: 'Ana', hue: 10 }, places: [['g-ChIJabc12345', 'Bar Teste', 'Pinheiros']], createdAt: 1 })
await call(B, 'GET', `/api/requests/${RID}`)
await call(B, 'POST', `/api/requests/${RID}/votes`, { kind: 'place', value: 'jazz-laje', voter: 'Beto', hue: 200 })
await call(B, 'POST', `/api/requests/${RID}/votes`, { kind: 'time', value: '20:00', voter: 'Beto' })
await call(A, 'POST', `/api/requests/${RID}/votes`, { kind: 'place', value: 'jazz-laje', voter: 'Ana' })
await call(B, 'POST', `/api/requests/${RID}/suggestions`, { placeId: 'boteco-x', by: 'Beto', comment: 'bom' })
await call(B, 'POST', `/api/requests/${RID}/messages`, { text: 'bora!', name: 'Beto' })
const ph = await call(B, 'POST', `/api/requests/${RID}/photos`, { data: jpeg(3000), voter: 'Beto' })
await call(A, 'GET', `/api/requests/${RID}`)
if (ph?.id) await call(A, 'GET', `/media/${RID}/${ph.id}.jpg`)
await call(A, 'POST', `/api/requests/${RID}/decide`, { placeId: 'jazz-laje', time: '20:00' })
await call(A, 'POST', `/api/requests/${RID}/reopen`, {})
await call(A, 'POST', `/api/requests/${RID}/decide`, { placeId: 'jazz-laje', time: '20:00' })
await call(A, 'GET', '/api/requests/mine')
await call(A, 'GET', '/api/groups')
await call(A, 'GET', '/api/inbox')
await call(A, 'POST', '/api/inbox/read', {})
await call(B, 'GET', '/api/social')
await call(A, 'GET', '/api/ranking')
await call(A, 'GET', '/api/ratings')
await call(A, 'GET', '/api/places')
await call(A, 'GET', '/api/places/curation')
await call(A, 'GET', '/api/people')
await call(A, 'GET', '/api/events')
await call(A, 'GET', '/api/invites')
await call(A, 'GET', '/api/lists/mine')
await call(A, 'GET', '/api/reviews/mine')
await call(A, 'GET', '/api/submissions/mine')
await call(A, 'GET', '/api/venues/active')
await call(A, 'POST', '/api/me/photo', { data: jpeg(2000) })
if (me?.pid) await call(B, 'GET', `/media/a/${me.pid}.jpg`)
await call(A, 'POST', '/api/reviews', { id: 'rv-par-a', placeId: 'jazz-laje',  verdict: 'amei', note: 'ótimo', aspects: { atendimento: 5, comida: 4 }, again: true, with: 'amigos', requestId: RID })
await call(B, 'POST', '/api/reviews', { id: 'rv-par-b', placeId: 'jazz-laje',  verdict: 'ok', note: 'normal' })
await call(B, 'GET', '/api/places/jazz-laje/reviews')
await call(A, 'GET', '/api/ratings')
await call(A, 'GET', '/api/ranking')
if (me?.pid) await call(B, 'GET', `/api/people/${me.pid}`)
await call(B, 'GET', '/api/people/by-handle/ana_par')
await call(A, 'POST', '/api/feedback', { text: 'teste', score: 5, path: '/x' })
await call(A, 'POST', '/api/track', { events: [{ id: 'e-1', name: 'abriu_app', path: '/', props: { src: 'x' }, at: 1 }] })
await call(A, 'POST', '/api/leads', { placeId: 'jazz-laje', placeName: 'Jazz', day: 'sáb', time: '20:00', people: 4, name: 'Ana', contact: 'x' })
await call(A, 'POST', '/api/groups', { name: 'Turma paridade' })
const groups = await call(A, 'GET', '/api/groups')
const gid = (Array.isArray(groups) ? groups : groups?.groups ?? [])[0]?.id
if (gid) {
  await call(A, 'POST', `/api/groups/${gid}/chat`, { text: 'oi turma' })
  await call(A, 'GET', `/api/groups/${gid}/chat`)
  await call(A, 'GET', `/api/groups/${gid}`)
}
if (ADMIN) {
  for (const p of ['/api/admin/check', '/api/stats', '/api/admin/users', '/api/admin/reports', '/api/admin/claims', '/api/submissions', '/api/places/review'])
    await call(A, 'GET', p, null, { 'x-admin-key': ADMIN })
}
if (ph?.id) await call(B, 'POST', `/api/photos/${ph.id}/delete`, {})
await call(A, 'POST', `/api/requests/${RID}/delete`, {})
await call(B, 'GET', `/api/requests/${RID}`)
await call(A, 'POST', '/api/me/delete', {})
await call(B, 'POST', '/api/me/delete', {})
