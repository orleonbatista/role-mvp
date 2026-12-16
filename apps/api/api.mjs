// Backend de dados do rolê (testes com amigos): SQLite nativo do Node (node:sqlite, Node ≥ 22.13),
// servido pelo mesmo gateway/túnel do LLM em /api/*. Guarda só o que precisa ser COMPARTILHADO entre
// aparelhos: pedidos, votos, sugestões, decisão, eventos enviados/curadoria, métricas, feedback e leads.
// Catálogo, ranking e perfil continuam no aparelho (o app funciona sem backend e sincroniza quando ele está no ar).
import { openDb } from './db.mjs'
import { makeBlob } from './blob.mjs'
import { track } from './pending.mjs'
import { curatorProfile } from './curator.mjs'
import { emf } from './emf.mjs'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DATA = process.env.ROLE_DATA_DIR ?? join(dirname(fileURLToPath(import.meta.url)), 'data')
mkdirSync(DATA, { recursive: true })

/** chave da curadoria: gerada no 1º start, fica em data/admin-key.txt (nunca vai pro git) */
const KEY_FILE = join(DATA, 'admin-key.txt')
if (!existsSync(KEY_FILE)) writeFileSync(KEY_FILE, randomBytes(18).toString('base64url'))
const ADMIN_KEY = readFileSync(KEY_FILE, 'utf8').trim()
export const adminKeyFile = KEY_FILE
export const dataDir = DATA

const db = openDb(DATA)
const blob = makeBlob(DATA)
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, author_device TEXT NOT NULL, created_at INTEGER NOT NULL,
    decided_place TEXT, decided_time TEXT, decided_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS votes (
    request_id TEXT NOT NULL, device TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, voter TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (request_id, device, kind)
  );
  CREATE TABLE IF NOT EXISTS suggestions (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL, place_id TEXT NOT NULL, by_name TEXT NOT NULL, comment TEXT NOT NULL,
    hue INTEGER, device TEXT NOT NULL, at INTEGER NOT NULL, place TEXT, UNIQUE (request_id, place_id, by_name)
  );
  CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendente', device TEXT NOT NULL, at INTEGER NOT NULL, reviewed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, device TEXT NOT NULL, name TEXT NOT NULL, src TEXT, path TEXT, props TEXT, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS places (
    id TEXT PRIMARY KEY, snap TEXT NOT NULL, comment TEXT, status TEXT NOT NULL DEFAULT 'ok', motivo TEXT,
    device TEXT NOT NULL, at INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 1, lat REAL, lng REAL, coords_at INTEGER, reviewed_at INTEGER
  );
  -- recuradoria: cada revisão de um lugar curado (o serviço muda com o tempo; a curadoria vence em 12 meses)
  CREATE TABLE IF NOT EXISTS curation_log (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, device TEXT NOT NULL, verdict TEXT NOT NULL, note TEXT, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_curation_place ON curation_log(place_id, at);
  CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, device TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, device TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
  -- base regional (OpenStreetMap, ODbL): carregada quando alguém se cadastra numa região ainda não coberta
  CREATE TABLE IF NOT EXISTS base_places (id TEXT PRIMARY KEY, row TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, area TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS base_areas (cell TEXT PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL, label TEXT NOT NULL, count INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_base_lat ON base_places(lat, lng);
  -- pessoas (LGPD: só com consentimento; "apagar meus dados" remove tudo do aparelho)
  CREATE TABLE IF NOT EXISTS users (
    device TEXT PRIMARY KEY, data TEXT NOT NULL, hood TEXT, lat REAL, lng REAL, consent_at INTEGER NOT NULL,
    token_hash TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY, device TEXT NOT NULL, place_id TEXT NOT NULL, request_id TEXT, verdict TEXT NOT NULL, note TEXT NOT NULL,
    name TEXT NOT NULL, hue INTEGER, place TEXT, status TEXT NOT NULL DEFAULT 'ok', motivo TEXT, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ix_reviews_place ON reviews(place_id);
  -- turmas: cada votação vira (ou reaproveita) uma turma; quem vota entra
  CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT, owner_device TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL, device TEXT NOT NULL, name TEXT NOT NULL, hue INTEGER, joined_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, device)
  );
  CREATE INDEX IF NOT EXISTS ix_gm_device ON group_members(device);
  -- aprendizado da IA: pedido → critérios confirmados (exemplos pro prompt) + termos que o app não cobre
  CREATE TABLE IF NOT EXISTS examples (
    id TEXT PRIMARY KEY, device TEXT NOT NULL, text TEXT NOT NULL, tokens TEXT NOT NULL, ai TEXT NOT NULL, final TEXT NOT NULL,
    corrected INTEGER NOT NULL, unmet TEXT NOT NULL, engine TEXT, at INTEGER NOT NULL
  );
  -- avisos no celular (Web Push): inscrição por aparelho
  CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, device TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_push_device ON push_subs(device);
  -- época dos perfis: quando sobe, todo aparelho refaz o cadastro (reset geral de perfis)
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  -- lugar do OSM → place_id do Google (o place_id é o único dado do Google que os termos deixam guardar)
  CREATE TABLE IF NOT EXISTS gmatch (osm_id TEXT PRIMARY KEY, place_id TEXT, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_votes_req ON votes(request_id);

  CREATE INDEX IF NOT EXISTS ix_sug_req ON suggestions(request_id);
  CREATE INDEX IF NOT EXISTS ix_events_at ON events(at);
`)

// migração: coluna com o resumo do lugar do Google na sugestão (bancos criados antes dela)
// orçamento mensal do Google por SKU (teto do gratuito): o app reserva antes de cada chamada paga
db.exec('CREATE TABLE IF NOT EXISTS google_usage (month TEXT NOT NULL, sku TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (month, sku))')
if (!db.prepare("SELECT 1 FROM pragma_table_info('suggestions') WHERE name = 'place'").get()) db.exec('ALTER TABLE suggestions ADD COLUMN place TEXT')
if (!db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name = 'group_id'").get()) db.exec('ALTER TABLE requests ADD COLUMN group_id TEXT')
if (!db.prepare("SELECT 1 FROM pragma_table_info('base_areas') WHERE name = 'radius'").get()) db.exec('ALTER TABLE base_areas ADD COLUMN radius INTEGER NOT NULL DEFAULT 2500')
// decisão em grupo: vários horários por pessoa, presença confirmada, recados e prazo de votação
db.exec(`
  CREATE TABLE IF NOT EXISTS slots (request_id TEXT NOT NULL, device TEXT NOT NULL, slot TEXT NOT NULL, voter TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (request_id, device, slot));
  CREATE TABLE IF NOT EXISTS rsvps (request_id TEXT NOT NULL, device TEXT NOT NULL, status TEXT NOT NULL, voter TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (request_id, device));
  CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, request_id TEXT NOT NULL, device TEXT NOT NULL, voter TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_msg_req ON messages(request_id, at);
  CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, request_id TEXT NOT NULL, device TEXT NOT NULL, voter TEXT NOT NULL, bytes INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_photos_req ON photos(request_id, at);
  -- fotos do lugar que são nossas (enviadas pela casa ou pela comunidade), com nota da IA pro carrossel
  CREATE TABLE IF NOT EXISTS place_photos (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, source TEXT NOT NULL, device TEXT NOT NULL, bytes INTEGER NOT NULL,
    score REAL, reason TEXT, status TEXT NOT NULL DEFAULT 'avaliando', at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_pphotos ON place_photos(place_id, status, score);
  -- página da casa: quem reivindicou, dados que a casa edita, destaque pago e oferta pra grupos
  CREATE TABLE IF NOT EXISTS venues (
    place_id TEXT PRIMARY KEY, owner_device TEXT, status TEXT NOT NULL, claim TEXT, data TEXT NOT NULL DEFAULT '{}',
    sponsored_until INTEGER, at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  -- sessão: token aleatório (só o hash fica aqui) ligado ao aparelho/conta; depois que um aparelho tem sessão,
  -- o id dele sozinho não vale mais como credencial
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, device TEXT NOT NULL, at INTEGER NOT NULL, last_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_sess_dev ON sessions(device);
  -- rede social: amizades (pedido → aceite), bloqueios, listas de curadoria e chat da turma
  CREATE TABLE IF NOT EXISTS friendships (a TEXT NOT NULL, b TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (a, b));
  CREATE TABLE IF NOT EXISTS parties (id TEXT PRIMARY KEY, device TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS party_guests (party_id TEXT NOT NULL, device TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, plus INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (party_id, device));
  CREATE TABLE IF NOT EXISTS bring (id TEXT PRIMARY KEY, device TEXT NOT NULL, title TEXT NOT NULL, items TEXT NOT NULL, at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, device TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS blocks (device TEXT NOT NULL, blocked TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (device, blocked));
  CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, device TEXT NOT NULL, title TEXT NOT NULL, places TEXT NOT NULL DEFAULT '[]', public INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS group_messages (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, device TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_gmsg ON group_messages(group_id, at);
  CREATE TABLE IF NOT EXISTS place_videos (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, video_id TEXT NOT NULL, url TEXT NOT NULL, device TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (place_id, device), UNIQUE (place_id, video_id));
  CREATE TABLE IF NOT EXISTS gphotos (hash TEXT PRIMARY KEY, name TEXT NOT NULL, bytes INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS hidden (kind TEXT NOT NULL, target_id TEXT NOT NULL, why TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, target_id));
  CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, kind TEXT NOT NULL, target_id TEXT NOT NULL, device TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'aberta', UNIQUE (kind, target_id, device));
`)
if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'handle'").get()) db.exec('ALTER TABLE users ADD COLUMN handle TEXT')
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_handle ON users(handle)')
if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'name_norm'").get()) db.exec('ALTER TABLE users ADD COLUMN name_norm TEXT')
db.exec('CREATE INDEX IF NOT EXISTS ix_users_name ON users(name_norm)')
// caixa de notificações: tudo que vira aviso no celular também fica aqui (dá pra ver depois, mesmo sem avisos ligados)
db.exec(`CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, device TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, url TEXT NOT NULL, ref TEXT, actor TEXT, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS ix_inbox ON inbox(device, at);`)
if (!db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name = 'reopened_at'").get()) db.exec('ALTER TABLE requests ADD COLUMN reopened_at INTEGER')
if (!db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name = 'voters'").get()) db.exec("ALTER TABLE requests ADD COLUMN voters TEXT NOT NULL DEFAULT 'link'")
if (!db.prepare("SELECT 1 FROM pragma_table_info('groups') WHERE name = 'visibility'").get()) db.exec("ALTER TABLE groups ADD COLUMN visibility TEXT NOT NULL DEFAULT 'privada'")
// admins da turma (o dono é sempre admin) e link de convite da turma (sem precisar de votação)
if (!db.prepare("SELECT 1 FROM pragma_table_info('group_members') WHERE name = 'role'").get()) db.exec('ALTER TABLE group_members ADD COLUMN role TEXT')
if (!db.prepare("SELECT 1 FROM pragma_table_info('groups') WHERE name = 'invite'").get()) db.exec('ALTER TABLE groups ADD COLUMN invite TEXT')
// grupo do WhatsApp e trilha (playlist do Spotify) da turma: links que o admin cola
if (!db.prepare("SELECT 1 FROM pragma_table_info('groups') WHERE name = 'links'").get()) db.exec('ALTER TABLE groups ADD COLUMN links TEXT')
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ix_groups_invite ON groups(invite) WHERE invite IS NOT NULL')
// avaliação detalhada: nota por item (1–5) e extras (voltaria? com quem foi)
if (!db.prepare("SELECT 1 FROM pragma_table_info('reviews') WHERE name = 'aspects'").get()) db.exec('ALTER TABLE reviews ADD COLUMN aspects TEXT')
if (!db.prepare("SELECT 1 FROM pragma_table_info('reviews') WHERE name = 'extra'").get()) db.exec('ALTER TABLE reviews ADD COLUMN extra TEXT')
if (!db.prepare("SELECT 1 FROM pragma_table_info('group_messages') WHERE name = 'ref'").get()) db.exec('ALTER TABLE group_messages ADD COLUMN ref TEXT')
if (!db.prepare("SELECT 1 FROM pragma_table_info('inbox') WHERE name = 'actor'").get()) db.exec('ALTER TABLE inbox ADD COLUMN actor TEXT')
if (!db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name = 'review_notified'").get()) db.exec('ALTER TABLE requests ADD COLUMN review_notified INTEGER')
if (!db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name = 'closes_at'").get()) { db.exec('ALTER TABLE requests ADD COLUMN closes_at INTEGER'); db.exec('ALTER TABLE requests ADD COLUMN close_notified INTEGER') }
if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'role'").get()) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'usuario'")
if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'google_sub'").get()) {
  db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT'); db.exec('ALTER TABLE users ADD COLUMN email TEXT')
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_users_google ON users(google_sub)')
// backlog dez/2026: "não topo", disponibilidade, check-in, rolês da semana, voz do curador, âncoras, ofertas e cardápio
db.exec(`
  CREATE TABLE IF NOT EXISTS approvals (request_id TEXT NOT NULL, device TEXT NOT NULL, place_id TEXT NOT NULL, val INTEGER NOT NULL, voter TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (request_id, device, place_id));
  CREATE TABLE IF NOT EXISTS avail (request_id TEXT NOT NULL, device TEXT NOT NULL, days TEXT NOT NULL, voter TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (request_id, device));
  CREATE TABLE IF NOT EXISTS checkins (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, device TEXT NOT NULL, name TEXT, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_checkins ON checkins(place_id, at);
  CREATE INDEX IF NOT EXISTS ix_checkins_dev ON checkins(device, at);
  CREATE TABLE IF NOT EXISTS weekly (week TEXT NOT NULL, place_id TEXT NOT NULL, device TEXT NOT NULL, note TEXT NOT NULL, place TEXT, at INTEGER NOT NULL, PRIMARY KEY (week, place_id));
  CREATE TABLE IF NOT EXISTS voices (place_id TEXT NOT NULL, device TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (place_id, device));
  CREATE TABLE IF NOT EXISTS anchors (device TEXT PRIMARY KEY, area TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS venue_offers (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, request_id TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ix_voffers ON venue_offers(request_id);
  CREATE TABLE IF NOT EXISTS menus (place_id TEXT PRIMARY KEY, items TEXT NOT NULL, status TEXT NOT NULL, device TEXT NOT NULL, at INTEGER NOT NULL);
`)
// painel de produto (ADR 41): agregados por dia do Brasil, guardados para sempre; os eventos brutos ficam 180 dias
db.exec(`
  CREATE TABLE IF NOT EXISTS metrics_daily (day TEXT NOT NULL, metric TEXT NOT NULL, dim TEXT NOT NULL DEFAULT '', value REAL NOT NULL, PRIMARY KEY (day, metric, dim));
  CREATE INDEX IF NOT EXISTS ix_events_name_at ON events(name, at);
  CREATE INDEX IF NOT EXISTS ix_events_device_at ON events(device, at);
`)
// denúncias antigas (antes da tabela hidden): o que já tinha 3 continua oculto
db.prepare("INSERT OR IGNORE INTO hidden (kind, target_id, why, at) SELECT kind, target_id, 'denúncias', MAX(at) FROM reports WHERE status = 'aberta' GROUP BY kind, target_id HAVING COUNT(*) >= 3").run()

/* ---------- validação ---------- */
const RE = {
  request: /^r-[a-z0-9-]{1,24}$/,
  sub: /^ev-u-[a-z0-9-]{1,40}$/,
  device: /^[a-z0-9-]{8,40}$/,
  // catálogo (ex.: jazz-laje) ou Google Places (g-ChIJ...)
  place: /^(?:[a-z0-9-]{2,60}|g-[A-Za-z0-9_-]{5,120}|o-[nwr]\d{1,14})$/,
  evName: /^[a-z_]{2,40}$/,
}
const str = (v, n) => String(v ?? '').slice(0, n)
const int = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d)
const json = (v, max) => { const s = JSON.stringify(v ?? null); return s.length <= max ? s : null }
const parse = (s) => { try { return JSON.parse(s) } catch { return null } }

/** lugar do catálogo comunitário: [id (g-<place_id>), nome, tipo, bairro, estilos, preço, vibes, ocasiões].
 *  Do Google só o place_id; o resto é o que a pessoa confirmou. */
const list = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => str(x, 20))
function snap(v) {
  if (!Array.isArray(v) || !/^(g-[A-Za-z0-9_-]{5,120}|o-[nwr]\d{1,14})$/.test(String(v[0]))) return null
  const out = [String(v[0]), str(v[1], 80), ['bar', 'restaurante', 'balada', 'evento'].includes(v[2]) ? v[2] : 'bar', str(v[3], 40), list(v[4], 3), int(v[5]), list(v[6], 2), list(v[7], 3)]
  const i = v[9] && typeof v[9] === 'object' ? v[9] : null
  const info = i ? Object.fromEntries([
    ...['r', 'c', 'la', 'lo'].map((k) => [k, Number.isFinite(Number(i[k])) && i[k] !== null ? Number(i[k]) : undefined]),
    ...['o', 'b', 'm', 'g'].map((k) => [k, typeof i[k] === 'boolean' ? i[k] : undefined]),
    ['n', typeof i.n === 'string' ? i.n.slice(0, 160) : undefined],
  ].filter(([, x]) => x !== undefined)) : null
  // 9º = 'b' (sem curadoria, Google ao vivo); 10º = resumo pra quem vota (nota/atributos/motivo da IA)
  return info ? [...out, v[8] === 'b' ? 'b' : '', info] : v[8] === 'b' ? [...out, 'b'] : out
}

const keyOk = (req) => {
  const k = Buffer.from(String(req.headers['x-admin-key'] ?? ''))
  const a = Buffer.from(ADMIN_KEY)
  return k.length === a.length && timingSafeEqual(k, a)
}
/* ---------- papéis (RBAC): admin > curador > usuario ----------
   admin = e-mail Google na lista (data/admins.json ou ADMIN_EMAILS) ou quem tem a chave da curadoria (acesso de emergência).
   Papel vale só pra aparelho ligado a conta Google — o id do aparelho sozinho não promove ninguém. */
const ADMINS_FILE = join(DATA, 'admins.json')
if (!existsSync(ADMINS_FILE)) writeFileSync(ADMINS_FILE, JSON.stringify(['orleonbatista@gmail.com']))
const adminEmails = () => {
  try { return new Set([...JSON.parse(readFileSync(ADMINS_FILE, 'utf8')), ...String(process.env.ADMIN_EMAILS ?? '').split(',')].map((e) => String(e).trim().toLowerCase()).filter(Boolean)) } catch { return new Set() }
}
export function roleOf(device) {
  if (!RE.device.test(String(device ?? ''))) return 'usuario'
  const u = db.prepare('SELECT email, role, google_sub FROM users WHERE device = ?').get(device)
  if (!u?.google_sub) return 'usuario'
  if (u.email && adminEmails().has(String(u.email).toLowerCase())) return 'admin'
  return u.role === 'curador' || u.role === 'admin' ? u.role : 'usuario'
}
const devOf = (req) => String(req.headers['x-device'] ?? '')
const sha = (t) => createHash('sha256').update(String(t)).digest('hex')
function newSession(device) {
  const token = randomBytes(24).toString('base64url')
  db.prepare('INSERT INTO sessions (token_hash, device, at, last_at) VALUES (?, ?, ?, ?)').run(sha(token), device, Date.now(), Date.now())
  return token
}
/** confere a sessão antes de qualquer rota: com token, o aparelho vem dele (o X-Device é ignorado);
 *  sem token, só vale um aparelho que ainda não tem sessão (transição) — id vazado de quem já tem sessão não abre nada */
/** aparelho a usar no login Google: o da sessão; sem sessão, o informado só se ele ainda não tem sessão;
 *  senão um aparelho novo (quem tem um id vazado não consegue ligar a própria conta ao aparelho de outra pessoa) */
export function deviceForLogin(req) {
  const claimed = String(req.headers['x-device'] ?? '')
  if (req.headers['x-session']) return claimed // já trocado pelo da sessão em resolveSession
  if (!claimed || db.prepare('SELECT 1 FROM sessions WHERE device = ? LIMIT 1').get(claimed)) return `d-${randomBytes(10).toString('hex')}`
  return claimed
}
export function resolveSession(req, path) {
  const tok = String(req.headers['x-session'] ?? '')
  if (tok) {
    const s = db.prepare('SELECT device, last_at FROM sessions WHERE token_hash = ?').get(sha(tok))
    if (!s) return { error: 'session' }
    if (Date.now() - s.last_at > 3600_000) db.prepare('UPDATE sessions SET last_at = ? WHERE token_hash = ?').run(Date.now(), sha(tok))
    req.headers['x-device'] = s.device
    return null
  }
  const claimed = String(req.headers['x-device'] ?? '')
  if (!claimed || path === '/api/auth/google' || path === '/api/health') return null
  if (db.prepare('SELECT 1 FROM sessions WHERE device = ? LIMIT 1').get(claimed)) return { error: 'session' }
  return null
}
export function isAdminReq(req) { return isAdmin(req) }
function isAdmin(req) { return keyOk(req) || roleOf(devOf(req)) === 'admin' }
function isCurator(req) { return isAdmin(req) || roleOf(devOf(req)) === 'curador' }

/* ---------- consultas ---------- */
const q = {
  getReq: db.prepare('SELECT * FROM requests WHERE id = ?'),
  insReq: db.prepare('INSERT OR IGNORE INTO requests (id, data, author_device, created_at) VALUES (?, ?, ?, ?)'),
  updReq: db.prepare('UPDATE requests SET data = ? WHERE id = ? AND author_device = ?'),
  setGroup: db.prepare('UPDATE requests SET group_id = ? WHERE id = ?'),
  decide: db.prepare('UPDATE requests SET decided_place = ?, decided_time = ?, decided_at = ? WHERE id = ? AND author_device = ?'),
  votes: db.prepare('SELECT device, kind, value, voter, at FROM votes WHERE request_id = ? ORDER BY at'),
  vote: db.prepare(`INSERT INTO votes (request_id, device, kind, value, voter, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (request_id, device, kind) DO UPDATE SET value = excluded.value, voter = excluded.voter, at = excluded.at`),
  sugs: db.prepare("SELECT id, place_id AS placeId, by_name AS byName, comment, hue, device, at, place FROM suggestions WHERE request_id = ? AND id NOT IN (SELECT target_id FROM hidden WHERE kind = 'suggestion') ORDER BY at"),
  sug: db.prepare('INSERT OR IGNORE INTO suggestions (id, request_id, place_id, by_name, comment, hue, device, at, place) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  insSub: db.prepare('INSERT OR IGNORE INTO submissions (id, data, device, at) VALUES (?, ?, ?, ?)'),
  subs: db.prepare('SELECT * FROM submissions ORDER BY at DESC LIMIT 200'),
  mySubs: db.prepare('SELECT id, status, reviewed_at FROM submissions WHERE device = ?'),
  setSub: db.prepare('UPDATE submissions SET status = ?, reviewed_at = ? WHERE id = ?'),
  published: db.prepare("SELECT data, at FROM submissions WHERE status = 'aprovado' ORDER BY at"),
  insEv: db.prepare('INSERT OR IGNORE INTO events (id, device, name, src, path, props, at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  getPlace: db.prepare('SELECT * FROM places WHERE id = ?'),
  insPlace: db.prepare('INSERT INTO places (id, snap, comment, status, motivo, device, at, lat, lng, coords_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  usePlace: db.prepare('UPDATE places SET uses = uses + 1 WHERE id = ?'),
  okPlaces: db.prepare("SELECT snap FROM places WHERE status = 'ok' ORDER BY uses DESC, at DESC LIMIT 500"),
  reviewPlaces: db.prepare("SELECT * FROM places WHERE status != 'ok' OR motivo IS NOT NULL ORDER BY at DESC LIMIT 200"),
  setPlace: db.prepare('UPDATE places SET status = ?, reviewed_at = ? WHERE id = ?'),
  // termos do Google: coordenadas só por 30 dias
  expireCoords: db.prepare('UPDATE places SET lat = NULL, lng = NULL, coords_at = NULL WHERE coords_at < ?'),
  insFb: db.prepare('INSERT OR IGNORE INTO feedback (id, device, data, at) VALUES (?, ?, ?, ?)'),
  insLead: db.prepare('INSERT OR IGNORE INTO leads (id, device, data, at) VALUES (?, ?, ?, ?)'),
}

// o id do aparelho é a credencial de quem usa: nunca sai do servidor pra terceiros. Fora daqui vai um apelido estável
// (hash com sal secreto), suficiente pro app saber "esse voto é meu?" sem permitir se passar por outra pessoa
const SALT_FILE = join(DATA, 'pseudo-salt.txt')
if (!existsSync(SALT_FILE)) writeFileSync(SALT_FILE, randomBytes(24).toString('hex'))
const SALT = readFileSync(SALT_FILE, 'utf8').trim()
const pseudo = (device) => (device ? `u-${createHash('sha256').update(SALT + device).digest('hex').slice(0, 16)}` : device)
const hide = (rows) => rows.map((x) => ({ ...x, device: pseudo(x.device) }))

/** abre vaga na votação (máx. 6 opções): sai a opção mais antiga que veio da IA e ainda não tem voto. Opção com voto,
 *  ou que alguém da turma pôs (sugestão/pedido da turma), nunca sai sozinha. Devolve os ids que saíram, ou null se não deu. */
function makeRoom(data, requestId, need) {
  const free = 6 - data.optionIds.length
  if (free >= need) return []
  const voted = new Set(db.prepare("SELECT DISTINCT value FROM votes WHERE request_id = ? AND kind = 'place'").all(requestId).map((x) => x.value))
  const byPeople = new Set(db.prepare('SELECT place_id FROM suggestions WHERE request_id = ?').all(requestId).map((x) => x.place_id))
  const out = data.optionIds.filter((x) => !voted.has(x) && !byPeople.has(x)).slice(0, need - free)
  if (out.length < need - free) return null
  data.optionIds = data.optionIds.filter((x) => !out.includes(x))
  data.removed = [...(data.removed ?? []), ...out].slice(-30)
  return out
}

function requestState(id, viewer) {
  const r = q.getReq.get(id)
  if (!r) return null
  return {
    request: { ...parse(r.data), id: r.id, createdAt: r.created_at },
    authorDevice: pseudo(r.author_device), me: pseudo(viewer), groupId: r.group_id ?? undefined, voters: r.voters ?? 'link', canVote: !viewer || canVoteIn(r, viewer),
    decision: r.decided_place ? { placeId: r.decided_place, time: r.decided_time ?? undefined, at: r.decided_at } : null,
    reopenedAt: r.reopened_at ?? null,
    votes: hide(q.votes.all(id)),
    slots: hide(db.prepare('SELECT device, slot, voter, at FROM slots WHERE request_id = ? ORDER BY at').all(id)),
    rsvps: hide(db.prepare('SELECT device, status, voter, at FROM rsvps WHERE request_id = ? ORDER BY at').all(id)),
    messages: db.prepare("SELECT id, device, voter, text, at FROM messages WHERE request_id = ? AND id NOT IN (SELECT target_id FROM hidden WHERE kind = 'message') ORDER BY at DESC LIMIT 30").all(id).reverse().map((x) => ({ ...x, device: pseudo(x.device) })),
    closesAt: r.closes_at ?? null,
    // quem está na votação (só quem tem perfil), com reputação: base pra adicionar como amigo
    participants: participantsOf(id).filter((d) => !viewer || !isBlocked(viewer, d)).map((d) => {
      const u = qp.getUser.get(d)
      if (!u) return null
      const p = parse(u.data) ?? {}
      const rep = reputationOf(d)
      return { pid: pseudo(d), handle: handleOf(d), photo: avatarVersion(d), name: p.name ?? 'Alguém', hue: p.hue ?? 200, level: rep.level, points: rep.points, me: d === viewer, author: d === r.author_device }
    }).filter(Boolean),
    photos: db.prepare("SELECT id, device, voter, at FROM photos WHERE request_id = ? AND id NOT IN (SELECT target_id FROM hidden WHERE kind = 'photo') ORDER BY at").all(id).map((x) => ({ ...x, device: pseudo(x.device) })),
    suggestions: q.sugs.all(id).map((x) => ({ ...x, device: pseudo(x.device), place: x.place ? parse(x.place) : undefined })),
    approvals: db.prepare('SELECT device, place_id, val, voter FROM approvals WHERE request_id = ?').all(id).map((x) => ({ device: pseudo(x.device), placeId: x.place_id, val: x.val, voter: x.voter })),
    avail: db.prepare('SELECT device, days, voter FROM avail WHERE request_id = ? ORDER BY at').all(id).map((x) => ({ device: pseudo(x.device), days: parse(x.days) ?? [], voter: x.voter })),
    // gostos da turma sem dizer de quem é cada um (ordem embaralhada): o app calcula "combina com X de Y"
    tastes: participantsOf(id).map((d) => parse(qp.getUser.get(d)?.data ?? 'null')?.niches).filter((n) => Array.isArray(n) && n.length).map((n) => [...n].sort()).sort(() => Math.random() - 0.5),
    offersOff: !!parse(r.data)?.noOffers,
  }
}

function peopleStats() {
  const users = db.prepare('SELECT data, hood, google_sub FROM users WHERE consent_at > 0').all()
  const byHood = {}, byNiche = {}
  for (const u of users) {
    const d = parse(u.data) ?? {}
    if (u.hood) byHood[u.hood] = (byHood[u.hood] ?? 0) + 1
    for (const n of d.niches ?? []) byNiche[n] = (byNiche[n] ?? 0) + 1
  }
  const one = (sql) => db.prepare(sql).get().n
  return {
    users: users.length, withGoogle: users.filter((u) => u.google_sub).length, byHood, byNiche,
    reviews: one("SELECT COUNT(*) AS n FROM reviews WHERE status = 'ok'"),
    groups: one('SELECT COUNT(*) AS n FROM groups'),
    activeGroups: one('SELECT COUNT(*) AS n FROM (SELECT group_id FROM group_members GROUP BY group_id HAVING COUNT(*) >= 2)'),
    examples: one('SELECT COUNT(*) AS n FROM examples'), corrected: one('SELECT COUNT(*) AS n FROM examples WHERE corrected = 1'),
    unmet: (() => { const c = {}; for (const r of db.prepare('SELECT unmet FROM examples').all()) for (const u of parse(r.unmet) ?? []) c[u] = (c[u] ?? 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 10) })(),
  }
}

/** chamadas ao Google por SKU (eventos google_call dos aparelhos), no mês e hoje (UTC, como o Google cobra) */
function apiStats() {
  const d = new Date(), m0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), t0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const month = {}, today = {}
  for (const e of db.prepare("SELECT props, at FROM events WHERE name = 'google_call' AND at >= ?").all(m0)) {
    const sku = parse(e.props)?.sku ?? '?'
    month[sku] = (month[sku] ?? 0) + 1
    if (e.at >= t0) today[sku] = (today[sku] ?? 0) + 1
  }
  return { month, today }
}

const FUNNEL_STEPS = [['abriu o app', 'app_open'], ['fez o cadastro', 'onboarding_done'], ['criou pedido', 'request_created'], ['mandou pro grupo', 'share_sent'], ['votou', 'vote_cast'], ['fechou rolê', 'decided'], ['avaliou', 'review_saved']]
/** aparelhos distintos por evento num intervalo */
const distinctBy = (t0, t1) => Object.fromEntries(db.prepare('SELECT name, COUNT(DISTINCT device) n FROM events WHERE at >= ? AND at < ? GROUP BY name').all(t0, t1).map((r) => [r.name, Number(r.n)]))

/** funil dos últimos 30 dias: pessoas (aparelhos distintos por etapa) e pedidos (do criado ao avaliado) */
function funnelStats() {
  const since = Date.now() - 30 * 86_400_000
  const d = distinctBy(since, Date.now() + 60_000)
  const people = FUNNEL_STEPS.map(([label, name]) => ({ label, n: d[name] ?? 0 }))
  const one = (sql) => Number(db.prepare(sql).get(since).n)
  const requests = [
    { label: 'pedidos criados', n: one('SELECT COUNT(*) n FROM requests WHERE created_at >= ?') },
    { label: 'com voto de outra pessoa', n: one('SELECT COUNT(DISTINCT r.id) n FROM requests r JOIN votes v ON v.request_id = r.id AND v.device != r.author_device WHERE r.created_at >= ?') },
    { label: 'fechados', n: one('SELECT COUNT(*) n FROM requests WHERE created_at >= ? AND decided_place IS NOT NULL') },
    { label: 'avaliados depois', n: one("SELECT COUNT(DISTINCT r.id) n FROM requests r JOIN reviews v ON v.request_id = r.id WHERE r.created_at >= ?") },
  ]
  return { people, requests }
}

// tudo com agregação no banco: antes o /api/stats lia a tabela de eventos inteira a cada 15 s
function stats() {
  const counts = {}, bySrc = {}
  let total = 0
  for (const r of db.prepare("SELECT COALESCE(src, 'direto') s, name, COUNT(*) n FROM events GROUP BY 1, 2").all()) {
    const n = Number(r.n)
    counts[r.name] = (counts[r.name] ?? 0) + n
    total += n
    const row = (bySrc[r.s] ??= { app_open: 0, vote_cast: 0, onboarding_done: 0, request_created: 0, story_shared: 0, event_group_created: 0 })
    if (r.name in row) row[r.name] += n
  }
  const span = db.prepare('SELECT MIN(at) a, MAX(at) b, COUNT(DISTINCT device) d FROM events').get()
  return {
    counts, total, devices: Number(span?.d ?? 0), bySrc, people: peopleStats(), apis: apiStats(), funnel: funnelStats(),
    firstAt: span?.a == null ? undefined : Number(span.a), lastAt: span?.b == null ? undefined : Number(span.b),
    recent: db.prepare('SELECT device, name, src, path, props, at FROM events ORDER BY at DESC LIMIT 30').all().map((e) => ({ ...e, at: Number(e.at), props: parse(e.props) ?? {} })),
    feedback: db.prepare('SELECT data, at FROM feedback ORDER BY at DESC LIMIT 100').all().map((f) => ({ ...parse(f.data), at: f.at })),
    leads: db.prepare('SELECT data, at FROM leads ORDER BY at DESC LIMIT 100').all().map((l) => ({ ...parse(l.data), at: l.at })),
    totals: {
      requests: db.prepare('SELECT COUNT(*) AS n FROM requests').get().n,
      votes: db.prepare('SELECT COUNT(*) AS n FROM votes').get().n,
      suggestions: db.prepare('SELECT COUNT(*) AS n FROM suggestions').get().n,
      decided: db.prepare('SELECT COUNT(*) AS n FROM requests WHERE decided_place IS NOT NULL').get().n,
    },
  }
}

/* ---------- painel de produto (ADR 41, fase 2) ----------
   Cada dia do Brasil (UTC-3) que termina vira linhas em metrics_daily (guardadas para sempre). O tick agrega os dias que
   faltam e apaga eventos com mais de 180 dias, só depois que o dia deles já foi agregado. O /api/painel lê os agregados,
   calcula na hora o que ainda não fechou e usa os eventos brutos para o que depende de aparelho distinto no período. */
const DAY = 86_400_000, BRT = 3 * 3_600_000, KEEP_DAYS = 180
const dayOf = (at) => new Date(at - BRT).toISOString().slice(0, 10)
const dayStart = (day) => Date.parse(`${day}T00:00:00Z`) + BRT
const nextDay = (day) => dayOf(dayStart(day) + DAY + 1)
const p75 = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * 0.75))] }

/** linhas de um dia: [metric, dim, value] */
function computeDay(day) {
  const t0 = dayStart(day), t1 = t0 + DAY, rows = []
  for (const r of db.prepare('SELECT name, COUNT(*) n, COUNT(DISTINCT device) d FROM events WHERE at >= ? AND at < ? GROUP BY name').all(t0, t1)) {
    rows.push(['ev', r.name, Number(r.n)], ['evd', r.name, Number(r.d)])
  }
  rows.push(['dau', '', Number(db.prepare('SELECT COUNT(DISTINCT device) n FROM events WHERE at >= ? AND at < ?').get(t0, t1).n)])
  rows.push(['new', '', Number(db.prepare('SELECT COUNT(*) n FROM (SELECT device, MIN(at) f FROM events GROUP BY device) x WHERE x.f >= ? AND x.f < ?').get(t0, t1).n)])
  for (const r of db.prepare("SELECT COALESCE(src, 'direto') s, name, COUNT(DISTINCT device) n FROM events WHERE at >= ? AND at < ? AND name IN ('app_open', 'onboarding_done', 'request_created', 'vote_cast') GROUP BY 1, 2").all(t0, t1)) {
    rows.push(['src', `${String(r.s).slice(0, 40)}|${r.name}`, Number(r.n)])
  }
  const google = {}, lcp = [], ttfb = []
  for (const e of db.prepare("SELECT name, props FROM events WHERE at >= ? AND at < ? AND name IN ('google_call', 'web_vital')").all(t0, t1)) {
    const pr = parse(e.props) ?? {}
    if (e.name === 'google_call') { const k = String(pr.sku ?? '?').slice(0, 30); google[k] = (google[k] ?? 0) + 1 }
    else { if (Number.isFinite(pr.lcp)) lcp.push(pr.lcp); if (Number.isFinite(pr.ttfb)) ttfb.push(pr.ttfb) }
  }
  for (const [k, n] of Object.entries(google)) rows.push(['google', k, n])
  if (lcp.length) rows.push(['lcp_p75', '', p75(lcp)])
  if (ttfb.length) rows.push(['ttfb_p75', '', p75(ttfb)])
  let fbN = 0, fbSum = 0
  for (const f of db.prepare('SELECT data FROM feedback WHERE at >= ? AND at < ?').all(t0, t1)) { const sc = Number(parse(f.data)?.score); if (sc > 0) { fbN++; fbSum += sc } }
  if (fbN) rows.push(['fb_n', '', fbN], ['fb_sum', '', fbSum])
  rows.push(['req', '', Number(db.prepare(`SELECT COUNT(*) n FROM requests WHERE created_at >= ? AND created_at < ? AND ${NOT_TEST('author_device')}`).get(t0, t1).n)])
  rows.push(['decided', '', Number(db.prepare(`SELECT COUNT(*) n FROM requests WHERE decided_at >= ? AND decided_at < ? AND ${NOT_TEST('author_device')}`).get(t0, t1).n)])
  rows.push(['votes', '', Number(db.prepare(`SELECT COUNT(*) n FROM votes WHERE at >= ? AND at < ? AND ${NOT_TEST('device')}`).get(t0, t1).n)])
  return rows
}

function saveDay(day) {
  const rows = computeDay(day)
  const ins = db.prepare('INSERT OR REPLACE INTO metrics_daily (day, metric, dim, value) VALUES (?, ?, ?, ?)')
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM metrics_daily WHERE day = ?').run(day)
    for (const [m, d, v] of rows) ins.run(day, m, d, v)
    ins.run(day, '_done', '', Date.now())
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  publishDay(day, rows)
}

/** fase 3: os 4 números de produto do dia viram métricas no CloudWatch (com a hora do fim do dia, até 14 dias atrás) */
function publishDay(day, rows, now = Date.now()) {
  const at = dayStart(day) + DAY - 60_000
  if (now - at > 13 * DAY) return
  const get = (m) => rows.find((r) => r[0] === m && r[1] === '')?.[2] ?? 0
  emf('produto', { PedidosCriados: get('req'), Votos: get('votes'), RolesFechados: get('decided'), AparelhosAtivos: get('dau') }, { at })
}

/** chamado pelo tick: agrega até 7 dias que faltam (do mais antigo pro mais novo) e apaga eventos com mais de 180 dias */
export function painelDaily(now = Date.now()) {
  const yesterday = dayOf(now - DAY), floor = dayOf(now - KEEP_DAYS * DAY)
  // só olha até 1100 dias atrás (o alcance do /painel): um evento com hora errada (ex.: at = 1) não faz o tick andar desde 1970
  const first = db.prepare('SELECT MIN(at) a FROM events WHERE at >= ?').get(now - 1100 * DAY)?.a
  if (first == null) return { done: 0 }
  const done = new Set(db.prepare("SELECT day FROM metrics_daily WHERE metric = '_done' AND day >= ?").all(dayOf(Number(first))).map((r) => r.day))
  let day = dayOf(Number(first)), n = 0, missing = 0
  while (day <= yesterday && n < 7) {
    if (!done.has(day)) { saveDay(day); n++; done.add(day) }
    day = nextDay(day)
  }
  for (let d = dayOf(Number(first)); d < floor; d = nextDay(d)) if (!done.has(d)) { missing++; break }
  // só apaga eventos brutos de dias já agregados (D3: brutos 180 dias, agregados para sempre)
  const purged = missing ? 0 : Number(db.prepare('DELETE FROM events WHERE at < ?').run(dayStart(floor)).changes ?? 0)
  return { done: n, purged }
}

/** limpeza de dados de teste automático (E2E, auditoria), só por Invoke na Lambda (ação purgeTests). Apaga as contas de
 *  teste (@ que começa com e2e) e os aparelhos listados em `devices`, que precisam ser anônimos (sem conta) ou de teste:
 *  um aparelho com conta de verdade faz a chamada recusar tudo. Sem `apply: true` só conta o que sairia.
 *  Depois apaga os agregados dos dias afetados (e os anteriores a 2020, de horas erradas) e reagrega na hora. */
const PURGE_DEVICE_TABLES = ['reviews', 'group_members', 'votes', 'suggestions', 'feedback', 'leads', 'events', 'examples', 'slots', 'rsvps',
  'push_subs', 'sessions', 'blocks', 'lists', 'party_guests', 'parties', 'place_videos', 'approvals', 'avail', 'checkins', 'voices',
  'anchors', 'weekly', 'inbox', 'bring', 'invites', 'group_messages', 'messages', 'users']
const PURGE_REQUEST_TABLES = ['votes', 'suggestions', 'slots', 'rsvps', 'messages', 'approvals', 'avail']
export function purgeTestData(ev = {}, now = Date.now()) {
  const asked = [...new Set((Array.isArray(ev.devices) ? ev.devices : []).map(String))].slice(0, 500)
  const real = asked.filter((d) => { const h = db.prepare('SELECT handle FROM users WHERE device = ?').get(d); return h && !String(h.handle ?? '').startsWith('e2e') })
  if (real.length) return { ok: false, error: 'aparelho com conta de verdade na lista', real }
  const accounts = db.prepare("SELECT device FROM users WHERE handle LIKE 'e2e%'").all().map((r) => r.device)
  const devs = [...new Set([...accounts, ...asked])]
  // SQL montado aqui (nome de tabela e lista IN) não passa pelo pg-static, que só lê literais; foi testado no Postgres local
  const q = (sql) => db.prepare(sql)
  const count = (sql, args) => Number(q(sql).get(...args).n)
  const IN = `(${devs.map(() => '?').join(', ') || "''"})`
  const reqs = devs.length ? q(`SELECT id, created_at, decided_at FROM requests WHERE author_device IN ${IN}`).all(...devs) : []
  const days = new Set()
  if (devs.length) for (const r of q(`SELECT at FROM events WHERE device IN ${IN}`).all(...devs)) days.add(dayOf(Number(r.at)))
  for (const r of reqs) { days.add(dayOf(Number(r.created_at))); if (r.decided_at) days.add(dayOf(Number(r.decided_at))) }
  const out = { ok: true, apply: ev.apply === true, accounts: accounts.length, anonymous: devs.length - accounts.length, requests: reqs.length, rows: {}, days: [...days].sort() }
  for (const t of PURGE_DEVICE_TABLES) if (devs.length) out.rows[t] = count(`SELECT COUNT(*) n FROM ${t} WHERE device IN ${IN}`, devs)
  if (reqs.length) { const R = `(${reqs.map(() => '?').join(', ')})`, ids = reqs.map((r) => r.id); out.requestRows = {}; for (const t of PURGE_REQUEST_TABLES) out.requestRows[t] = count(`SELECT COUNT(*) n FROM ${t} WHERE request_id IN ${R}`, ids) }
  if (devs.length) out.rows.friendships = count(`SELECT COUNT(*) n FROM friendships WHERE a IN ${IN} OR b IN ${IN}`, [...devs, ...devs])
  // tabelas com arquivos ou conteúdo público não entram na limpeza; se tiverem algo desses aparelhos, só avisa
  const kept = {}
  for (const t of ['photos', 'place_photos', 'places', 'menus', 'submissions', 'reports', 'curation_log']) if (devs.length) { const n = count(`SELECT COUNT(*) n FROM ${t} WHERE device IN ${IN}`, devs); if (n) kept[t] = n }
  out.kept = kept
  out.rows.events_bad_time = count('SELECT COUNT(*) n FROM events WHERE at < ?', [946_684_800_000])
  out.rows.metrics_daily = count("SELECT COUNT(*) n FROM metrics_daily WHERE day < '2020-01-01'", []) + (days.size ? count(`SELECT COUNT(*) n FROM metrics_daily WHERE day IN (${[...days].map(() => '?').join(', ')})`, [...days]) : 0)
  if (!out.apply) return out
  db.exec('BEGIN')
  try {
    for (const r of reqs) {
      for (const t of PURGE_REQUEST_TABLES) q(`DELETE FROM ${t} WHERE request_id = ?`).run(r.id)
      db.prepare('DELETE FROM group_messages WHERE ref = ?').run(r.id)
      db.prepare('DELETE FROM inbox WHERE url LIKE ?').run(`%${r.id}`)
      db.prepare('DELETE FROM requests WHERE id = ?').run(r.id)
    }
    if (devs.length) {
      for (const t of PURGE_DEVICE_TABLES) q(`DELETE FROM ${t} WHERE device IN ${IN}`).run(...devs)
      q(`DELETE FROM friendships WHERE a IN ${IN} OR b IN ${IN}`).run(...devs, ...devs)
      db.prepare('DELETE FROM groups WHERE id NOT IN (SELECT group_id FROM group_members) AND id NOT IN (SELECT group_id FROM requests WHERE group_id IS NOT NULL)').run()
    }
    db.prepare('DELETE FROM events WHERE at < ?').run(946_684_800_000)
    db.prepare("DELETE FROM metrics_daily WHERE day < '2020-01-01'").run()
    if (days.size) q(`DELETE FROM metrics_daily WHERE day IN (${[...days].map(() => '?').join(', ')})`).run(...days)
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  for (const d of devs) blob.del(`avatars/${pseudo(d)}.jpg`)
  let redone = 0
  for (let i = 0; i < 20; i++) { const r = painelDaily(now); redone += r.done ?? 0; if (!r.done) break }
  out.redone = redone
  return out
}

const PAINEL_SERIES = ['dau', 'new', 'req', 'votes', 'decided', 'fb_n', 'fb_sum', 'lcp_p75', 'ttfb_p75']
const PAINEL_EVENTS = ['app_open', 'onboarding_done', 'request_created', 'results_viewed', 'share_sent', 'vote_cast', 'decided', 'review_saved', 'cta_new_request', 'lead_submitted', 'client_error', 'request_curated', 'request_uncurated', 'community_place', 'event_group_created']
const RE_DAY = /^\d{4}-\d{2}-\d{2}$/

/** GET /api/painel?from=AAAA-MM-DD&to=AAAA-MM-DD (dias do Brasil, inclusivos; padrão: últimos 30 dias) */
export function painel(query, now = Date.now()) {
  const today = dayOf(now)
  let to = RE_DAY.test(query.get('to') ?? '') ? query.get('to') : today
  if (to > today) to = today
  let from = RE_DAY.test(query.get('from') ?? '') ? query.get('from') : dayOf(dayStart(to) - 29 * DAY)
  if (from > to) from = to
  if (dayStart(to) - dayStart(from) > 1100 * DAY) from = dayOf(dayStart(to) - 1100 * DAY)
  const days = []
  for (let d = from; d <= to; d = nextDay(d)) days.push(d)
  const len = days.length, prevTo = dayOf(dayStart(from) - DAY), prevFrom = dayOf(dayStart(from) - len * DAY)

  // série diária: agregados guardados + os dias recentes que ainda não fecharam, calculados agora
  const byDay = new Map()
  for (const r of db.prepare('SELECT day, metric, dim, value FROM metrics_daily WHERE day >= ? AND day <= ?').all(prevFrom, to)) {
    const m = byDay.get(r.day) ?? byDay.set(r.day, { _done: false, rows: [] }).get(r.day)
    if (r.metric === '_done') m._done = true
    else m.rows.push([r.metric, r.dim, Number(r.value)])
  }
  const liveFrom = dayOf(now - 2 * DAY)
  for (let d = prevFrom; d <= to; d = nextDay(d)) if (d >= liveFrom && !byDay.get(d)?._done) byDay.set(d, { _done: false, rows: computeDay(d) })
  const val = (d, metric, dim = '') => byDay.get(d)?.rows.find((r) => r[0] === metric && r[1] === dim)?.[2] ?? 0
  const series = {}
  for (const k of PAINEL_SERIES) series[k] = days.map((d) => val(d, k))
  for (const e of PAINEL_EVENTS) series[e] = days.map((d) => val(d, 'ev', e))
  const sum = (list, metric, dim = '') => list.reduce((a, d) => a + val(d, metric, dim), 0)
  const prevDays = []
  for (let d = prevFrom; d <= prevTo; d = nextDay(d)) prevDays.push(d)
  const seriesPrev = {}
  for (const k of ['dau', 'req', 'votes', 'decided']) seriesPrev[k] = prevDays.map((d) => val(d, k))
  seriesPrev.client_error = prevDays.map((d) => val(d, 'ev', 'client_error'))

  // números do período e do período anterior, para comparar
  const t0 = dayStart(from), t1 = dayStart(to) + DAY, pt0 = dayStart(prevFrom)
  const dist = distinctBy(t0, t1), prevDist = distinctBy(pt0, t0)
  const avgOf = (list, k) => { const xs = list.map((d) => val(d, k)).filter((x) => x > 0); return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null }
  const kpis = (list, dd) => ({
    ativos: dd.app_open ?? 0, novos: sum(list, 'new'), pedidos: sum(list, 'req'), votos: sum(list, 'votes'), fechados: sum(list, 'decided'),
    avaliacoes: sum(list, 'ev', 'review_saved'), nota: sum(list, 'fb_n') ? Math.round((sum(list, 'fb_sum') / sum(list, 'fb_n')) * 10) / 10 : null,
    erros: sum(list, 'ev', 'client_error'), lcp: avgOf(list, 'lcp_p75'),
  })

  // metas de docs/produto/metricas.md, no período
  const ev = (e) => sum(days, 'ev', e)
  const ratio = (a, b) => (b ? Math.round((a / b) * 1000) / 1000 : null)
  const weeks = Math.max(1, len / 7)
  const ctaDev = dist.cta_new_request ?? 0
  const voters = Number(db.prepare('SELECT COUNT(*) n FROM (SELECT DISTINCT request_id, device FROM votes WHERE at >= ? AND at < ?) x').get(t0, t1).n)
  const ctaToReq = ctaDev ? Number(db.prepare("SELECT COUNT(DISTINCT a.device) n FROM events a JOIN events b ON b.device = a.device AND b.name = 'request_created' AND b.at > a.at AND b.at < ? WHERE a.name = 'cta_new_request' AND a.at >= ? AND a.at < ?").get(t1, t0, t1).n) : 0
  const metas = [
    { key: 'pedidos_por_org', label: 'Pedidos por organizador por semana', value: ratio(ev('request_created'), (dist.request_created ?? 0) * weeks), target: 1, unit: 'x' },
    { key: 'compartilha', label: 'Pedidos compartilhados', value: ratio(ev('share_sent'), ev('request_created')), target: 0.5, unit: '%' },
    { key: 'votantes', label: 'Votantes por pedido compartilhado', value: ratio(voters, ev('share_sent')), target: 3, unit: 'x' },
    { key: 'fecha', label: 'Votações que fecham', value: ratio(ev('decided'), ev('share_sent')), target: 0.4, unit: '%' },
    { key: 'vira_org', label: 'Votante que vira organizador', value: ratio(ctaToReq, ctaDev), target: 0.1, unit: '%' },
    { key: 'avalia', label: 'Foi e avaliou', value: ratio(ev('review_saved'), ev('decided')), target: 0.3, unit: '%' },
    { key: 'reserva', label: 'Interesse em reserva', value: ratio(ev('lead_submitted'), ev('results_viewed')), target: 0.05, unit: '%' },
  ]

  // origem (aparelhos distintos por dia somados; quem volta em dias diferentes conta de novo)
  const origem = {}
  for (const d of days) for (const r of byDay.get(d)?.rows ?? []) {
    if (r[0] !== 'src') continue
    const [src, name] = r[1].split('|')
    ;(origem[src] ??= { src, app_open: 0, onboarding_done: 0, request_created: 0, vote_cast: 0 })[name] += r[2]
  }

  // retenção semanal: quem abriu o app pela primeira vez na semana X e voltou nas semanas X+1..X+4 (segunda a domingo)
  const WEEK = 7 * DAY, wk = (at) => Math.floor((at - BRT + 3 * DAY) / WEEK), nowW = wk(now)
  const firstW = new Map(), seen = new Map()
  for (const r of db.prepare("SELECT device, MIN(at) f FROM events WHERE name = 'app_open' GROUP BY device").all()) {
    const w = wk(Number(r.f)); if (w >= nowW - 8) firstW.set(r.device, w)
  }
  for (const r of db.prepare("SELECT DISTINCT device, (at + 248400000) / 604800000 w FROM events WHERE name = 'app_open' AND at >= ?").all((nowW - 8) * WEEK - 3 * DAY + BRT)) {
    if (firstW.has(r.device)) (seen.get(r.device) ?? seen.set(r.device, new Set()).get(r.device)).add(Number(r.w))
  }
  const cohorts = new Map()
  for (const [dev, w] of firstW) {
    const c = cohorts.get(w) ?? cohorts.set(w, { n: 0, back: [0, 0, 0, 0] }).get(w)
    c.n++
    for (let k = 1; k <= 4; k++) if (seen.get(dev)?.has(w + k)) c.back[k - 1]++
  }
  const retencao = [...cohorts.entries()].sort((a, b) => a[0] - b[0]).map(([w, c]) => ({
    semana: dayOf(w * WEEK - 3 * DAY + BRT), n: c.n,
    voltou: c.back.map((b, i) => (w + i + 1 <= nowW ? Math.round((b / c.n) * 100) : null)),
  }))

  // um dia só: série por hora
  let horas = null
  if (len === 1) {
    horas = Object.fromEntries(['app_open', 'request_created', 'vote_cast', 'decided'].map((e) => [e, Array(24).fill(0)]))
    for (const r of db.prepare("SELECT CAST((at - ?) / 3600000 AS INTEGER) h, name, COUNT(*) n FROM events WHERE at >= ? AND at < ? AND name IN ('app_open', 'request_created', 'vote_cast', 'decided') GROUP BY 1, 2").all(t0, t0, t1)) {
      const h = Number(r.h); if (h >= 0 && h < 24) horas[r.name][h] = Number(r.n)
    }
  }

  const g = {}
  for (const d of days) for (const r of byDay.get(d)?.rows ?? []) if (r[0] === 'google') g[r[1]] = (g[r[1]] ?? 0) + r[2]

  return {
    from, to, days, prev: { from: prevFrom, to: prevTo },
    kpis: kpis(days, dist), kpisPrev: kpis(prevDays, prevDist),
    series, seriesPrev, horas,
    funil: FUNNEL_STEPS.map(([label, name]) => ({ label, name, n: dist[name] ?? 0 })),
    metas, origem: Object.values(origem).sort((a, b) => b.app_open - a.app_open).slice(0, 12), retencao,
    google: { periodo: g, uso: googleUsage() },
    curadoria: { curados: ev('request_curated'), semCuradoria: ev('request_uncurated'), lugaresDaComunidade: ev('community_place') },
    // antes do corte de 180 dias só há agregados: aparelho distinto no período (ativos, funil, metas) fica incompleto
    aproximado: from < dayOf(now - KEEP_DAYS * DAY),
    geradoEm: now,
  }
}

/** catálogo comunitário: chamado pelo server.mjs depois da moderação (regras + LLM) */
const curatedSnap = (v) => snap(v)?.slice(0, 8) ?? null // no catálogo da comunidade o lugar é curado: sem a marca 'b'

export function insertPlace(body, device, verdict) {
  if (!RE.device.test(device)) return bad('device')
  const sp = curatedSnap(body.place)
  if (!sp) return bad('place')
  const existing = q.getPlace.get(sp[0])
  if (existing) { q.usePlace.run(sp[0]); return ok({ ok: true, status: existing.status, existing: true }) }
  const now = Date.now()
  const status = verdict.ok ? 'ok' : 'revisao'
  const lat = Number(body.lat), lng = Number(body.lng)
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng)
  q.insPlace.run(sp[0], JSON.stringify(sp), str(body.comment, 200), status, verdict.motivo || null, device, now, hasCoords ? lat : null, hasCoords ? lng : null, hasCoords ? now : null)
  return ok({ ok: true, status, motivo: verdict.motivo || undefined })
}
export const placeForModeration = (body) => {
  const sp = curatedSnap(body.place)
  return sp ? { name: sp[1], comment: str(body.comment, 200), exists: !!q.getPlace.get(sp[0]) } : null
}

/* ---------- roteamento ---------- */
const ok = (body) => [200, body]
const bad = (error, status = 400) => [status, { error }]

/** devolve [status, body]; quem chama cuida de CORS, limite e leitura do corpo */
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : NaN)
/** coordenadas dentro do Brasil (com folga) */
export const validLatLng = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && lat > -34 && lat < 6 && lng > -74 && lng < -34

/** remove nome/bairro de lugares do Google (g-) de pedidos e sugestões com mais de 30 dias, exceto os que a
 *  comunidade confirmou (tabela places). Fica só o place_id. */
/* ---------- fotos do Google compartilhadas: quem vê uma foto primeiro baixa do Google (gasta 1 da cota) e o servidor
   guarda os bytes; todo mundo depois pega daqui por 30 dias sem gastar cota. Só no ambiente de teste (em produção a
   regra do Google é não guardar conteúdo além de place_id e coordenada). */
export const GPHOTO_DAYS = 30
const gHash = (name) => createHash('sha256').update(String(name)).digest('hex').slice(0, 32)
// a referência da foto na Places API (New) costuma passar de 600 caracteres: com o teto antigo (600) o servidor
// recusava o nome (400), não guardava nada e cada aparelho pagava a mesma foto de novo (o S3 ficou vazio em dez/2026)
export const gphotoName = (n) => /^places\/[A-Za-z0-9_-]{10,200}\/photos\/[A-Za-z0-9_-]{10,2000}$/.test(String(n ?? ''))
export function gphotoGet(name) {
  const r = db.prepare('SELECT hash, at FROM gphotos WHERE hash = ?').get(gHash(name))
  return r && Date.now() - Number(r.at) < GPHOTO_DAYS * 86_400_000 ? `/media/g/${r.hash}.jpg` : null
}
export function gphotoPut(name, buf) {
  const hash = gHash(name)
  blob.put(`gphoto/${hash}.jpg`, buf)
  db.prepare('INSERT OR REPLACE INTO gphotos (hash, name, bytes, at) VALUES (?, ?, ?, ?)').run(hash, String(name).slice(0, 2300), buf.length, Date.now())
  return `/media/g/${hash}.jpg`
}
export function gphotoFile(hash) {
  if (!/^[a-f0-9]{32}$/.test(hash)) return null
  const r = db.prepare('SELECT at FROM gphotos WHERE hash = ?').get(hash)
  if (!r || Date.now() - Number(r.at) > GPHOTO_DAYS * 86_400_000) return null
  return blob.file(`gphoto/${hash}.jpg`)
}
/** faxina: foto guardada há mais de 30 dias sai do S3 e do banco (até 200 por rodada) */
export function purgeGphotos() {
  const old = db.prepare('SELECT hash FROM gphotos WHERE at < ? LIMIT 200').all(Date.now() - GPHOTO_DAYS * 86_400_000)
  for (const r of old) { blob.del(`gphoto/${r.hash}.jpg`); db.prepare('DELETE FROM gphotos WHERE hash = ?').run(r.hash) }
  return old.length
}

export function purgeGoogleSnaps() {
  const cut = Date.now() - 30 * 86_400_000
  const community = new Set(db.prepare("SELECT id FROM places WHERE status = 'ok'").all().map((r) => r.id))
  let n = 0
  for (const r of db.prepare('SELECT id, data FROM requests WHERE created_at < ?').all(cut)) {
    const d = parse(r.data)
    if (!d?.places?.length) continue
    const keep = d.places.filter((p) => !String(p[0]).startsWith('g-') || community.has(p[0]))
    if (keep.length !== d.places.length) { d.places = keep; db.prepare('UPDATE requests SET data = ? WHERE id = ?').run(JSON.stringify(d), r.id); n++ }
  }
  n += db.prepare("UPDATE suggestions SET place = NULL WHERE place IS NOT NULL AND at < ? AND place_id LIKE 'g-%' AND place_id NOT IN (SELECT id FROM places WHERE status = 'ok')").run(cut).changes
  db.prepare("UPDATE reviews SET place = NULL WHERE place IS NOT NULL AND at < ? AND place_id LIKE 'g-%' AND place_id NOT IN (SELECT id FROM places WHERE status = 'ok')").run(cut)
  if (n) console.log(`purga Google: ${n} registros com mais de 30 dias`)
}

/* ---------- pessoas: perfil, avaliações, turmas ---------- */
const NICHES = new Set(['jazz', 'listening', 'eletronica', 'drinks', 'boteco', 'gastronomia', 'ao-ar-livre', 'samba', 'rock', 'indie', 'cafe'])
const VERDICT_SCORE = { amei: 10, ok: 7, 'nao-curti': 3 }
const ASPECTS = ['atendimento', 'ambiente', 'comida', 'bebida', 'custo']
const OCCASIONS_R = ['amigos', 'date', 'aniversario', 'trabalho', 'familia', 'solo']
function cleanAspects(a) {
  if (!a || typeof a !== 'object') return null
  const out = Object.fromEntries(ASPECTS.map((k) => [k, Math.round(Number(a[k]))]).filter(([, v]) => v >= 1 && v <= 5))
  return Object.keys(out).length ? out : null
}
/** nota individual 0–10: média dos itens (×2) quando a pessoa deu nota por item; senão, pelo veredito */
const reviewScore = (verdict, aspects) => {
  const v = aspects ? Object.values(aspects) : []
  return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 2 * 10) / 10 : VERDICT_SCORE[verdict]
}
const RE_GROUP = /^t-[a-z0-9]{10}$/
const qp = {
  getUser: db.prepare('SELECT * FROM users WHERE device = ?'),
  putUser: db.prepare(`INSERT INTO users (device, data, hood, lat, lng, consent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(device) DO UPDATE SET data = excluded.data, hood = excluded.hood, lat = excluded.lat, lng = excluded.lng, consent_at = excluded.consent_at, updated_at = excluded.updated_at`),
  byGoogle: db.prepare('SELECT * FROM users WHERE google_sub = ?'),
  linkGoogle: db.prepare('UPDATE users SET google_sub = ?, email = ? WHERE device = ?'),
  insBare: db.prepare('INSERT INTO users (device, data, consent_at, created_at, updated_at, google_sub, email) VALUES (?, ?, 0, ?, ?, ?, ?)'),
  insReview: db.prepare(`INSERT OR REPLACE INTO reviews (id, device, place_id, request_id, verdict, note, name, hue, place, status, motivo, at, aspects, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  placeReviews: db.prepare(`SELECT id, device, verdict, note, name, hue, status, at, aspects, extra FROM reviews WHERE place_id = ? AND (status = 'ok' OR device = ?) ORDER BY at DESC LIMIT 40`),
  myReviews: db.prepare('SELECT id, place_id, request_id, verdict, note, place, at FROM reviews WHERE device = ? ORDER BY at'),
  ratings: db.prepare(`SELECT place_id, verdict, aspects FROM reviews WHERE status = 'ok'`),
  getGroup: db.prepare('SELECT * FROM groups WHERE id = ?'),
  insGroup: db.prepare('INSERT INTO groups (id, name, owner_device, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'),
  touchGroup: db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?'),
  renameGroup: db.prepare('UPDATE groups SET name = ? WHERE id = ?'),
  member: db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND device = ?'),
  addMember: db.prepare(`INSERT INTO group_members (group_id, device, name, hue, joined_at, last_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(group_id, device) DO UPDATE SET name = excluded.name, last_at = excluded.last_at`),
  leave: db.prepare('DELETE FROM group_members WHERE group_id = ? AND device = ?'),
  myGroups: db.prepare(`SELECT g.* FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.device = ? ORDER BY g.updated_at DESC LIMIT 20`),
  members: db.prepare('SELECT device, name, hue FROM group_members WHERE group_id = ? ORDER BY joined_at'),
  groupRequests: db.prepare('SELECT id, data, created_at, decided_place, author_device FROM requests WHERE group_id = ? ORDER BY created_at DESC LIMIT 6'),
  setReqGroup: db.prepare('UPDATE requests SET group_id = ? WHERE id = ?'),
}
const userName = (device) => parse(qp.getUser.get(device)?.data ?? 'null')?.name

/** perfil sem nada além do necessário: nome, @, cor, bairro, gosto e região arredondada (~1 km) */
function cleanProfile(b) {
  const p = b?.profile ?? {}
  const home = p.home && Number.isFinite(Number(p.home.lat)) ? { lat: Math.round(Number(p.home.lat) * 100) / 100, lng: Math.round(Number(p.home.lng) * 100) / 100, label: str(p.home.label, 40), city: str(p.home.city, 40), via: ['gps', 'cep', 'bairro'].includes(p.home.via) ? p.home.via : 'bairro' } : undefined
  return {
    name: str(p.name, 40).trim(), handle: str(p.handle, 30), hue: int(p.hue, 82), hood: str(p.hood, 40),
    niches: (Array.isArray(p.niches) ? p.niches : []).filter((n) => NICHES.has(n)).slice(0, 8),
    vibes: (Array.isArray(p.vibes) ? p.vibes : []).map((v) => str(v, 20)).slice(0, 6), home,
  }
}

/** login com Google (o token já foi validado no server.mjs): conta existente → devolve o aparelho/perfil dela;
 *  conta nova → liga ao aparelho atual */
export function googleLogin(sub, email, givenName, device) {
  if (!RE.device.test(device)) return bad('device')
  const now = Date.now()
  const acc = qp.byGoogle.get(sub)
  if (acc) {
    return ok({ existing: true, device: acc.device, session: newSession(acc.device), email, profile: parse(acc.data), consentAt: acc.consent_at,
      reviews: qp.myReviews.all(acc.device).map((r) => ({ ...r, place: r.place ? parse(r.place) : undefined })) })
  }
  const here = qp.getUser.get(device)
  if (here?.google_sub && here.google_sub !== sub) return bad('device_has_account', 409) // nunca troca a conta de um aparelho
  if (here) qp.linkGoogle.run(sub, email, device)
  else qp.insBare.run(device, JSON.stringify({ name: str(givenName, 40) }), now, now, sub, email)
  return ok({ existing: false, device, session: newSession(device), email, name: str(givenName, 40) })
}

/** avaliação "Quem foi" (moderação do comentário feita no server.mjs antes de chegar aqui) */
export function insertReview(body, device, verdict) {
  if (!RE.device.test(device)) return bad('device')
  const id = str(body.id, 30), placeId = String(body.placeId ?? '')
  if (!/^rv-[a-z0-9-]{1,24}$/.test(id) || !RE.place.test(placeId) || !(body.verdict in VERDICT_SCORE)) return bad('review')
  const rid = RE.request.test(String(body.requestId ?? '')) ? body.requestId : null
  const sp = snap(body.place)
  const name = userName(device) || str(body.name, 40) || 'Alguém'
  qp.insReview.run(id, device, placeId, rid, body.verdict, str(body.note, 400), name || 'Alguém', int(body.hue, 82), sp ? JSON.stringify(sp) : null,
    verdict.ok ? 'ok' : 'revisao', verdict.motivo || null, int(body.at, Date.now()),
    (() => { const a = cleanAspects(body.aspects); return a ? JSON.stringify(a) : null })(),
    (() => { const e = { again: typeof body.again === 'boolean' ? body.again : undefined, with: OCCASIONS_R.includes(body.with) ? body.with : undefined }; return e.again !== undefined || e.with ? JSON.stringify(e) : null })())
  return ok({ ok: true, status: verdict.ok ? 'ok' : 'revisao' })
}

/** admin da turma: o dono ou quem um admin promoveu */
function groupAdmin(g, device) {
  if (!g) return false
  if (g.owner_device === device) return true
  return db.prepare("SELECT role FROM group_members WHERE group_id = ? AND device = ?").get(g.id, device)?.role === 'admin'
}
function groupView(g, device) {
  return {
    id: g.id, name: g.name, mine: g.owner_device === device, admin: groupAdmin(g, device), updatedAt: g.updated_at, visibility: g.visibility ?? 'privada',
    // links só pra quem é da turma (o grupo do WhatsApp não pode vazar)
    links: qp.member.get(g.id, device) ? (parse(g.links ?? 'null') ?? {}) : {},
    members: db.prepare('SELECT device, name, hue, role FROM group_members WHERE group_id = ? ORDER BY joined_at').all(g.id).map((m) => ({ name: m.name, hue: m.hue, me: m.device === device, pid: pseudo(m.device), handle: handleOf(m.device), photo: avatarVersion(m.device), level: reputationOf(m.device).level, owner: m.device === g.owner_device, admin: m.device === g.owner_device || m.role === 'admin' })),
    requests: qp.groupRequests.all(g.id).map((r) => ({ id: r.id, text: parse(r.data)?.text ?? '', createdAt: r.created_at, decided: !!r.decided_place, mine: r.author_device === device })),
  }
}
/** quem pode votar: 'link' (qualquer um com o link) ou 'amigos' (amigos do autor e quem já está na turma) */
function canVoteIn(r, device) {
  if (!r || (r.voters ?? 'link') === 'link' || r.author_device === device) return true
  if (relation(r.author_device, device) === 'amigos') return true
  return !!(r.group_id && qp.member.get(r.group_id, device))
}
/** recado automático no chat da turma (nova votação, rolê fechado): liga a conversa à votação */
function groupNote(gid, text, ref) {
  if (!gid) return
  db.prepare('INSERT INTO group_messages (id, group_id, device, name, text, at, ref) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`gm-${randomBytes(6).toString('hex')}`, gid, 'system', 'rolê', text, Date.now(), ref ?? null)
}
/** quem vota/sugere num pedido de turma entra nela */
function joinGroupOf(requestId, device, name, hue) {
  const r = q.getReq.get(requestId)
  if (!r?.group_id) return
  const now = Date.now()
  let gid = r.group_id
  // primeiro convidado entrando num pedido cuja turma ainda é só o autor: se autor e convidado já têm uma turma juntos,
  // o pedido vai pra ela (a mesma galera vira uma turma só, em vez de uma por pedido)
  if (device !== r.author_device) {
    const ms = qp.members.all(gid)
    if (ms.length === 1 && ms[0].device === r.author_device) {
      const other = db.prepare(`SELECT g.id FROM groups g JOIN group_members a ON a.group_id = g.id AND a.device = ?
        JOIN group_members b ON b.group_id = g.id AND b.device = ? WHERE g.id != ? ORDER BY g.updated_at DESC LIMIT 1`).get(r.author_device, device, gid)
      if (other) {
        q.setGroup.run(other.id, requestId)
        db.prepare('UPDATE group_messages SET group_id = ? WHERE group_id = ?').run(other.id, gid)
        db.prepare('DELETE FROM group_members WHERE group_id = ?').run(gid)
        db.prepare('DELETE FROM groups WHERE id = ?').run(gid)
        gid = other.id
      }
    }
  }
  qp.addMember.run(gid, device, str(name, 40) || 'Alguém', int(hue, 200), now, now)
  qp.touchGroup.run(now, gid)
}

/** aparelhos de quem é admin (pra avisos de operação) */
function adminDevices() {
  const emails = adminEmails()
  return db.prepare('SELECT device, email FROM users WHERE google_sub IS NOT NULL').all().filter((u) => emails.has(String(u.email).toLowerCase())).map((u) => u.device)
}
const PHOTO_CAP = Number(process.env.ROLE_PHOTO_CAP_MB ?? 5000) * 1_000_000 // teto de disco pras fotos (padrão 5 GB)
function removePhoto(id) {
  const p = db.prepare('SELECT request_id FROM photos WHERE id = ?').get(id)
  if (!p) return
  blob.del(`photos/${p.request_id}/${id}.jpg`)
  db.prepare('DELETE FROM photos WHERE id = ?').run(id)
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const SITE = (process.env.ROLE_SITE_URL ?? 'https://orleonbatista.github.io/role-mvp').replace(/\/$/, '')
/** página só de prévia (og:*) pra um pedido: título com as opções; quem abre vai direto pra votação no app */
export function ogPage(id, search = '') {
  const r = q.getReq.get(id)
  const d = r ? parse(r.data) ?? {} : {}
  const names = (d.places ?? []).map((p) => (Array.isArray(p) ? p[1] : null)).filter(Boolean).slice(0, 3)
  const title = r ? (names.length ? `Vota: ${names.join(', ')}` : 'Onde vai ser o rolê? Vota aqui') : 'rolê.'
  const desc = r ? `"${String(d.text ?? '').slice(0, 120)}" · vota em 10 segundos, sem instalar nada.` : 'Diga o que você quer. A IA sugere, sua turma vota.'
  const to = `${SITE}/v/?id=${encodeURIComponent(id)}${search ? '&' + search.slice(1) : ''}`
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="rolê."><meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${SITE}/og.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url=${esc(to)}"><script>location.replace(${JSON.stringify(to)}+location.hash)</script></head><body></body></html>`
}

/** guarda foto do lugar e pede a nota da IA em segundo plano (sem IA de visão: entra com nota neutra) */
function addPlacePhoto(placeId, source, device, buf) {
  if ((db.prepare('SELECT SUM(bytes) b FROM photos').get().b ?? 0) + (db.prepare('SELECT SUM(bytes) b FROM place_photos').get().b ?? 0) + buf.length > PHOTO_CAP) return null
  if (source === 'comunidade' && db.prepare("SELECT COUNT(*) n FROM place_photos WHERE place_id = ? AND source = 'comunidade'").get(placeId).n >= 30) return null
  const id = `pp-${randomBytes(6).toString('hex')}`
  blob.put(`placephotos/${placeId}/${id}.jpg`, buf)
  db.prepare('INSERT INTO place_photos (id, place_id, source, device, bytes, at) VALUES (?, ?, ?, ?, ?, ?)').run(id, placeId, source, device, buf.length, Date.now())
  track(Promise.resolve(hooks.scorePhoto ? hooks.scorePhoto(`data:image/jpeg;base64,${buf.toString('base64')}`) : null)
    .then((r) => {
      const score = r && Number.isFinite(Number(r.nota)) ? Math.max(0, Math.min(10, Number(r.nota))) : 5
      const okUse = r ? r.serve !== false && score >= 5 : true
      db.prepare('UPDATE place_photos SET score = ?, reason = ?, status = ? WHERE id = ?').run(score, r ? String(r.motivo ?? '').slice(0, 120) : 'sem avaliação da IA', okUse ? 'ok' : 'recusada', id)
    })
    .catch(() => db.prepare("UPDATE place_photos SET score = 5, reason = 'IA indisponível', status = 'ok' WHERE id = ?").run(id)))
  return id
}
function removePlacePhoto(id) {
  const p = db.prepare('SELECT place_id FROM place_photos WHERE id = ?').get(id)
  if (!p) return
  blob.del(`placephotos/${p.place_id}/${id}.jpg`)
  db.prepare('DELETE FROM place_photos WHERE id = ?').run(id)
}
export function placePhotoFile(placeId, file) {
  if (!/^[A-Za-z0-9_-]{4,120}$/.test(placeId) || !/^pp-[a-f0-9]{12}\.jpg$/.test(file)) return null
  return blob.file(`placephotos/${placeId}/${file}`)
}

/** arquivo de uma foto (pro server.mjs servir em /media/); null se não existe */
export function photoFile(requestId, file) {
  if (!/^r-[a-z0-9-]{1,24}$/.test(requestId) || !/^ph-[a-f0-9]{12}\.jpg$/.test(file)) return null
  return blob.file(`photos/${requestId}/${file}`)
}

/* ---------- rede social: apoio ---------- */
// pseudo → aparelho (o apelido não se inverte; procura entre quem tem perfil, com cache)
const pseudoCache = new Map()
function deviceOfPseudo(p) {
  if (pseudoCache.has(p)) return pseudoCache.get(p)
  for (const u of db.prepare('SELECT device FROM users').all()) pseudoCache.set(pseudo(u.device), u.device)
  return pseudoCache.get(p) ?? null
}
const isBlocked = (owner, other) => !!db.prepare('SELECT 1 FROM blocks WHERE (device = ? AND blocked = ?) OR (device = ? AND blocked = ?)').get(owner, other, other, owner)
function relation(me, other) {
  const [a, b] = [me, other].sort()
  const r = db.prepare('SELECT status FROM friendships WHERE a = ? AND b = ?').get(a, b)
  if (!r) return 'nenhuma'
  if (r.status === 'amigos') return 'amigos'
  return r.status === `pedido:${me}` ? 'enviado' : 'recebido'
}
/** reputação só com o que é verificável: avaliação de rolê real, lugar indicado aceito, foto aprovada pela IA, rolê fechado */
function reputationOf(dev) {
  const reviews = db.prepare("SELECT COUNT(*) n FROM reviews WHERE device = ? AND status = 'ok'").get(dev).n
  const fromRole = db.prepare("SELECT COUNT(*) n FROM reviews WHERE device = ? AND status = 'ok' AND request_id IS NOT NULL").get(dev).n
  const photos = db.prepare("SELECT COUNT(*) n FROM place_photos WHERE device = ? AND status = 'ok'").get(dev).n
  const closed = db.prepare('SELECT COUNT(*) n FROM requests WHERE author_device = ? AND decided_place IS NOT NULL').get(dev).n
  const created = db.prepare('SELECT COUNT(*) n FROM requests WHERE author_device = ?').get(dev).n
  const voted = db.prepare("SELECT COUNT(DISTINCT request_id) n FROM votes WHERE device = ? AND request_id NOT IN (SELECT id FROM requests WHERE author_device = ?)").get(dev, dev).n
  const points = reviews * 10 + fromRole * 5 + photos * 3 + closed * 4 + Math.min(created, 20) * 2 + Math.min(voted, 30)
  const level = points >= 300 ? 'curador ouro' : points >= 120 ? 'curador prata' : points >= 40 ? 'curador bronze' : points > 0 ? 'iniciante' : 'novo'
  return { points, level, reviews, photos, closed, created, voted }
}

/** curadoria de alguém: nível e badges a partir do que foi aceito (curator.mjs) */
export function curatorOf(dev) {
  const at = []
  const hoods = new Set(), niches = new Map()
  const bump = (list) => { for (const n of Array.isArray(list) ? list : []) niches.set(n, (niches.get(n) ?? 0) + 1) }
  const places = db.prepare("SELECT snap, at FROM places WHERE device = ? AND status = 'ok'").all(dev)
  for (const p of places) { const sp = parse(p.snap) ?? []; if (sp[3]) hoods.add(sp[3]); bump(sp[4]); at.push(p.at) }
  const reviews = db.prepare("SELECT place, at FROM reviews WHERE device = ? AND status = 'ok'").all(dev)
  for (const r of reviews) { bump(parse(r.place ?? 'null')?.[4]); at.push(r.at) }
  const recur = db.prepare('SELECT at FROM curation_log WHERE device = ?').all(dev)
  const photos = db.prepare("SELECT at FROM place_photos WHERE device = ? AND status = 'ok'").all(dev)
  const events = db.prepare("SELECT at FROM submissions WHERE device = ? AND status = 'aprovado'").all(dev)
  for (const x of [...recur, ...photos, ...events]) at.push(x.at)
  const nums = at.map(Number).filter(Number.isFinite)
  return curatorProfile({
    places: places.length, reviews: reviews.length, recur: recur.length, photos: photos.length, events: events.length,
    hoods, niches, months: new Set(nums.map((t) => new Date(t - 3 * 3600_000).toISOString().slice(0, 7))), first: nums.length ? Math.min(...nums) : undefined,
  })
}
const curatorChip = (dev) => { const c = curatorOf(dev); return { level: c.level.n, name: c.level.name, xp: c.xp, badges: c.earned } }

/** quem participa de um pedido: autor + quem votou, marcou horário, confirmou presença ou mandou recado */
function participantsOf(requestId) {
  const r = q.getReq.get(requestId)
  const set = new Set(r ? [r.author_device] : [])
  for (const t of ['votes', 'slots', 'rsvps', 'messages', 'photos', 'approvals', 'avail']) for (const x of db.prepare(`SELECT DISTINCT device FROM ${t} WHERE request_id = ?`).all(requestId)) set.add(x.device)
  return [...set]
}
/** prazos vencidos: avisa o autor uma vez pra fechar o rolê (chamado pelo server a cada poucos minutos) */
const DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
/** "Sex 20h" | "Sáb 28/11 21h30" → quando o rolê acontece (mesma regra do app), no fuso de SP */
function slotAt(label, ref) {
  const hm = String(label ?? '').match(/(\d{1,2})h(\d{2})?/)
  if (!hm) return null
  const sp = (t) => new Date(new Date(t).toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }))
  const base = sp(ref)
  const dm = String(label).match(/(\d{1,2})\/(\d{1,2})/)
  let d
  if (dm) d = new Date(base.getFullYear(), Number(dm[2]) - 1, Number(dm[1]), Number(hm[1]), Number(hm[2] ?? 0))
  else {
    d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), Number(hm[1]), Number(hm[2] ?? 0))
    const wd = DAYS.findIndex((x) => String(label).toLowerCase().startsWith(x))
    if (wd >= 0) { d.setDate(d.getDate() + ((wd - base.getDay() + 7) % 7)); if (d < base - 3 * 3600_000) d.setDate(d.getDate() + 7) }
  }
  return d.getTime() + (ref - base.getTime()) // volta pro relógio real
}

export function checkDeadlines() {
  const now = Date.now()
  // convite pra curadoria depois do rolê: 3 h depois do horário fechado (ou 24 h depois de fechar, sem horário), uma vez
  for (const r of db.prepare('SELECT id, data, decided_place, decided_time, decided_at FROM requests WHERE decided_place IS NOT NULL AND review_notified IS NULL AND decided_at > ?').all(now - 14 * 86_400_000)) {
    const at = slotAt(r.decided_time, r.decided_at) ?? r.decided_at + 21 * 3600_000
    if (now < at + 3 * 3600_000) continue
    db.prepare('UPDATE requests SET review_notified = ? WHERE id = ?').run(now, r.id)
    const d = parse(r.data) ?? {}
    const name = (d.places ?? []).find((x) => Array.isArray(x) && x[0] === r.decided_place)?.[1] ?? 'o rolê'
    const to = participantsOf(r.id).filter((dv) => !db.prepare('SELECT 1 FROM reviews WHERE device = ? AND request_id = ?').get(dv, r.id))
    notify({ to, key: `rev-${r.id}`, title: `Como foi no ${name}?`, body: 'Avalie em 10 segundos: vira curadoria e soma pontos no seu perfil', url: `avaliar/${r.id}` })
  }
  for (const r of db.prepare('SELECT id, author_device, data FROM requests WHERE closes_at IS NOT NULL AND closes_at <= ? AND decided_place IS NULL AND close_notified IS NULL').all(now)) {
    db.prepare('UPDATE requests SET close_notified = ? WHERE id = ?').run(now, r.id)
    notify({ to: [r.author_device], key: `close-${r.id}`, title: 'A votação do seu rolê encerrou', body: `Feche o rolê: "${(parse(r.data)?.text ?? '').slice(0, 80)}"`, url: `pedido/${r.id}` })
  }
}

/* ---------- aprendizado: exemplos parecidos pro prompt da LLM ---------- */
const normTxt = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ')
const STOP = new Set(['de', 'da', 'do', 'com', 'pra', 'para', 'um', 'uma', 'no', 'na', 'em', 'e', 'o', 'a', 'que', 'quero', 'ate', 'os', 'as', 'meu', 'minha'])
const toks = (s) => [...new Set(normTxt(s).split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))]
const validEx = (e) => e && typeof e === 'object' && e.ocasiao && e.pessoas && e.orcamento && Array.isArray(e.itens) && e.itens.length <= 5 &&
  e.itens.every((i) => typeof i?.valor === 'string' && typeof i?.trecho === 'string' && i.trecho.length <= 60)
/** até k exemplos parecidos (Jaccard de palavras), priorizando os corrigidos por gente; só os que ensinam algo */
export function similarExamples(text, k = 3) {
  const t = new Set(toks(text))
  if (!t.size) return []
  const rows = db.prepare('SELECT text, tokens, final, corrected FROM examples ORDER BY at DESC LIMIT 2000').all()
  return rows.map((r) => {
    const o = r.tokens.split(' ')
    const inter = o.filter((w) => t.has(w)).length
    return { r, s: inter / (t.size + o.length - inter) + (r.corrected ? 0.1 : 0) }
  }).filter((x) => x.s >= 0.25 && normTxt(x.r.text).trim() !== normTxt(text).trim()).sort((a, b) => b.s - a.s).slice(0, k)
    // exemplo sem "local" (anterior ao campo) ensinaria a IA a ignorar o bairro: fica de fora
    .map(({ r }) => [r.text, parse(r.final)]).filter(([, f]) => validEx(f) && f.local && typeof f.local.valor === 'string')
}

/* ---------- avisos (o server.mjs pluga o envio em hooks.notify) ---------- */
export const hooks = { notify: null, scorePhoto: null, moderateText: null, readMenu: null }
export const pushSubsOf = (devices) => devices.length ? db.prepare(`SELECT endpoint, p256dh, auth, device FROM push_subs WHERE device IN (${devices.map(() => '?').join(',')})`).all(...devices).map((r) => ({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth }, device: r.device })) : []
export const dropPushSub = (endpoint) => db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint)
const placeNameIn = (r, placeId) => (parse(r.data)?.places ?? []).find((p) => p[0] === placeId)?.[1]
function notify(e) {
  try {
    const now = Date.now()
    const kind = String(e.key ?? '').replace(/-.*$/, '') || 'aviso'
    for (const d of new Set(e.to ?? [])) {
      // mesma chave em sequência (ex.: vários votos) atualiza a notificação em vez de empilhar
      const same = db.prepare('SELECT id FROM inbox WHERE device = ? AND ref = ? AND read = 0 AND at > ?').get(d, e.key ?? '', now - 3600_000)
      if (same) db.prepare('UPDATE inbox SET title = ?, body = ?, url = ?, at = ? WHERE id = ?').run(e.title, e.body ?? '', e.url ?? '', now, same.id)
      else db.prepare('INSERT INTO inbox (id, device, kind, title, body, url, ref, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(`nt-${randomBytes(6).toString('hex')}`, d, kind, e.title, e.body ?? '', e.url ?? '', e.key ?? '', e.from ? pseudo(e.from) : null, now)
    }
    db.prepare('DELETE FROM inbox WHERE at < ?').run(now - 60 * 86_400_000)
  } catch { /* caixa nunca derruba a API */ }
  try { hooks.notify?.(e) } catch { /* aviso nunca derruba a API */ }
}
/** foto de perfil: versão (data do envio) ou null; o arquivo fica em data/avatars/<apelido>.jpg */
const avatarVersion = (d) => { const v = parse(db.prepare('SELECT data FROM users WHERE device = ?').get(d)?.data ?? 'null')?.photoAt; return typeof v === 'number' ? v : null }
export function avatarFile(pid) {
  if (!/^u-[a-f0-9]{16}$/.test(pid)) return null
  return blob.file(`avatars/${pid}.jpg`)
}
const handleOf = (d) => { const h = db.prepare('SELECT handle FROM users WHERE device = ?').get(d)?.handle; return h ? `@${h}` : null }
// conta de teste automático (E2E, auditoria, sondas): nome "E2E …" ou "[E2E] …", ou @ que começa com e2e. Não entra
// em listas públicas (ranking, curadores); antes só o nome "E2E…" era filtrado e sobravam @e2elocal, @e2eprobe etc.
const isTestAccount = (name, handle) => /^\[?e2e/i.test(String(name ?? '').trim()) || /^@?e2e/i.test(String(handle ?? ''))
/** chamada de teste automático: navegador controlado por automação, headless, ou aparelho com conta de teste */
const isAutomated = (req, body, device) => body?.automated === true || /HeadlessChrome|Playwright/i.test(String(req.headers['user-agent'] ?? '')) || isTestAccount(userName(device), handleOf(device))
// aparelhos de contas de teste (o @ nasce do nome, então "E2E …" vira @e2e…), para tirar das contagens por tabela
const NOT_TEST = (col) => `${col} NOT IN (SELECT device FROM users WHERE handle LIKE 'e2e%')`
const slugHandle = (h) => String(h ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^@/, '').replace(/[^a-z0-9_.]/g, '').slice(0, 20)
// nome normalizado indexado pra busca de pessoas (NF30)
for (const u of db.prepare('SELECT device, data FROM users WHERE name_norm IS NULL').all()) db.prepare('UPDATE users SET name_norm = ? WHERE device = ?').run(normTxt(parse(u.data)?.name ?? ''), u.device)
// quem se cadastrou antes do @ ganha um a partir do nome
for (const u of db.prepare('SELECT device, data FROM users WHERE handle IS NULL').all()) {
  const want = slugHandle(parse(u.data)?.handle || parse(u.data)?.name) || 'role'
  let h = want
  for (let i = 2; db.prepare('SELECT 1 FROM users WHERE handle = ?').get(h); i++) h = `${want}${i}`
  db.prepare('UPDATE users SET handle = ? WHERE device = ?').run(h, u.device)
}

function handlePeople(method, path, body, device, now) {
  let m
  if (method === 'GET' && path === '/api/me') {
    const u = qp.getUser.get(device)
    return u ? ok({ profile: { ...parse(u.data), handle: u.handle ? `@${u.handle}` : parse(u.data)?.handle }, consentAt: u.consent_at, email: u.email ?? undefined, role: roleOf(device), pid: pseudo(device) }) : bad('not_found', 404)
  }
  if (method === 'POST' && path === '/api/me') {
    const consentAt = int(body.consentAt, 0)
    if (!consentAt) return bad('consent')
    const p = cleanProfile(body)
    if (p.name.length < 2) return bad('profile')
    const ex = qp.getUser.get(device)
    { const old = parse(ex?.data ?? 'null'); if (old?.photoAt) p.photoAt = old.photoAt } // a foto de perfil não vem do celular nesse envio
    qp.putUser.run(device, JSON.stringify(p), p.hood, p.home?.lat ?? null, p.home?.lng ?? null, consentAt, ex?.created_at ?? now, now)
    db.prepare('UPDATE users SET name_norm = ? WHERE device = ?').run(normTxt(p.name), device)
    // @ único: mantém o que já tem; senão tenta o pedido e, se ocupado, acrescenta número
    let handle = ex?.handle ?? null
    if (!handle) {
      const fromHandle = slugHandle(p.handle)
      const want = (fromHandle.length >= 3 ? fromHandle : slugHandle(p.name)) || 'role'
      handle = want
      for (let i = 2; db.prepare('SELECT 1 FROM users WHERE handle = ? AND device != ?').get(handle, device); i++) handle = `${want}${i}`
      db.prepare('UPDATE users SET handle = ? WHERE device = ?').run(handle, device)
    }
    return ok({ ok: true, handle: `@${handle}` })
  }
  // foto de perfil (jpeg já reduzido no celular, até ~300 KB); data: null tira a foto
  if (method === 'POST' && path === '/api/me/photo') {
    const u = qp.getUser.get(device)
    if (!u) return bad('perfil', 403)
    const pid = pseudo(device)
    const file = `avatars/${pid}.jpg`
    const d = parse(u.data) ?? {}
    if (body.data == null) { blob.del(file); delete d.photoAt }
    else {
      const buf = Buffer.from(String(body.data).replace(/^data:image\/jpeg;base64,/, ''), 'base64')
      if (buf.length < 1000 || buf.length > 320_000 || buf[0] !== 0xff || buf[1] !== 0xd8) return bad('photo')
      blob.put(file, buf)
      d.photoAt = now
    }
    db.prepare('UPDATE users SET data = ? WHERE device = ?').run(JSON.stringify(d), device)
    return ok({ ok: true, photo: d.photoAt ?? null, pid })
  }
  // trocar o @ (único; 3 a 20 letras, números, ponto ou _)
  if (method === 'POST' && path === '/api/me/handle') {
    if (!qp.getUser.get(device)) return bad('perfil', 403)
    const h = slugHandle(body.handle)
    if (!/^[a-z0-9_.]{3,20}$/.test(h)) return ok({ ok: false, error: 'handle' })
    if (db.prepare('SELECT 1 FROM users WHERE handle = ? AND device != ?').get(h, device)) return ok({ ok: false, error: 'taken' })
    db.prepare('UPDATE users SET handle = ? WHERE device = ?').run(h, device)
    const u = qp.getUser.get(device); const d = parse(u.data) ?? {}; d.handle = `@${h}`
    db.prepare('UPDATE users SET data = ? WHERE device = ?').run(JSON.stringify(d), device)
    return ok({ ok: true, handle: `@${h}` })
  }
  if (method === 'POST' && path === '/api/me/delete') {
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM users WHERE device = ?').run(device)
      db.prepare('DELETE FROM reviews WHERE device = ?').run(device)
      db.prepare('DELETE FROM group_members WHERE device = ?').run(device)
      db.prepare("UPDATE votes SET voter = 'Alguém' WHERE device = ?").run(device)
      db.prepare("UPDATE suggestions SET by_name = 'Alguém' WHERE device = ?").run(device)
      db.prepare('DELETE FROM feedback WHERE device = ?').run(device)
      db.prepare('DELETE FROM leads WHERE device = ?').run(device)
      db.prepare('DELETE FROM events WHERE device = ?').run(device)
      for (const t of ['slots', 'rsvps', 'push_subs', 'sessions', 'blocks', 'lists', 'party_guests', 'parties', 'place_videos', 'approvals', 'avail', 'checkins', 'voices', 'anchors', 'weekly']) db.prepare(`DELETE FROM ${t} WHERE device = ?`).run(device)
      db.prepare('DELETE FROM friendships WHERE a = ? OR b = ?').run(device, device); db.prepare('DELETE FROM inbox WHERE device = ?').run(device); blob.del(`avatars/${pseudo(device)}.jpg`); db.prepare("UPDATE group_messages SET name = 'Alguém' WHERE device = ?").run(device)
      db.prepare("UPDATE messages SET voter = 'Alguém' WHERE device = ?").run(device)
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
    return ok({ ok: true })
  }
  if (method === 'GET' && path === '/api/reviews/mine') return ok(qp.myReviews.all(device).map((r) => ({ ...r, place: r.place ? parse(r.place) : undefined })))
  if ((m = path.match(/^\/api\/places\/([^/]{2,130})\/reviews$/)) && method === 'GET') {
    if (!RE.place.test(m[1])) return bad('place')
    const rows = qp.placeReviews.all(m[1], device)
    const okRows = rows.filter((r) => r.status === 'ok')
    const items = rows.map((r) => { const a = parse(r.aspects ?? 'null'), e = parse(r.extra ?? 'null') ?? {}; return { id: r.id, name: r.name, hue: r.hue, verdict: r.verdict, note: r.note, at: r.at, mine: r.device === device, pending: r.status !== 'ok', pid: pseudo(r.device), score: reviewScore(r.verdict, a), aspects: a ?? undefined, again: e.again, with: e.with } })
    const okItems = items.filter((r) => !r.pending)
    const score = okItems.length ? Math.round((okItems.reduce((a, r) => a + r.score, 0) / okItems.length) * 10) / 10 : null
    // média por item e quantos voltariam (só de quem respondeu)
    const aspects = Object.fromEntries(ASPECTS.map((k) => { const v = okItems.map((r) => r.aspects?.[k]).filter((x) => x); return [k, v.length ? [Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10, v.length] : null] }).filter(([, v]) => v))
    const ag = okItems.filter((r) => typeof r.again === 'boolean')
    return ok({ score, count: okItems.length, aspects, again: ag.length ? [ag.filter((r) => r.again).length, ag.length] : null, items })
  }
  if (method === 'GET' && path === '/api/ratings') {
    const acc = {}
    for (const r of qp.ratings.all()) { const a = (acc[r.place_id] ??= [0, 0]); a[0] += reviewScore(r.verdict, parse(r.aspects ?? 'null')); a[1] += 1 }
    return ok(Object.fromEntries(Object.entries(acc).map(([k, [sum, n]]) => [k, [Math.round((sum / n) * 10) / 10, n]])))
  }
  if (method === 'GET' && path === '/api/groups') return ok(qp.myGroups.all(device).map((g) => groupView(g, device)).filter((g) => g.members.length >= 2 || !g.requests.length)) // turma de uma pessoa só (de votação) não é turma; criada à mão aparece
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/(name|leave)$/)) && method === 'POST') {
    if (!qp.member.get(m[1], device)) return bad('not_member', 403)
    if (m[2] === 'leave') { qp.leave.run(m[1], device); return ok({ ok: true }) }
    qp.renameGroup.run(str(body.name, 40).trim() || null, m[1])
    return ok({ ok: true })
  }
  return null
}

/* ---------- teto mensal do Google (grátis por SKU, com 10% de folga pra contagem que escapa) ----------
   Grátis/mês (Google Maps Platform, mar/2025): Text Search Pro 5.000; Text Search e Place Details Enterprise
   + Atmosphere 1.000 cada; Place Details Photos 1.000; Maps Static 10.000. IDs only não cobra. */
export const GOOGLE_FREE = { text_pro: 5000, text_ent_atm: 1000, details_ent_atm: 1000, photo: 1000, static: 10000 }
const GOOGLE_CAP = Object.fromEntries(Object.entries(GOOGLE_FREE).map(([k, v]) => [k, Math.floor(v * 0.9)]))
const monthKey = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7) // mês do Brasil (UTC-3)
/* Teto diário: o console do Google Cloud (projeto role-mvp, Places API (New) > Cotas) corta por método e por dia,
   bem abaixo do mês. Em 5 e 6/12/2026 o app passou de 300 SearchText e 60 GetPhotoMedia no dia e o Google respondeu
   429 com folga no teto do mês. Os dois SKUs de busca saem da mesma cota (SearchText). Se mudar a cota no console,
   mude aqui. 95% da cota, pra contagem que escapa. O dia do Google vira à meia-noite do Pacífico. */
export const GOOGLE_DAILY = { searchText: 300, getPlace: 60, getPhoto: 60 }
const GOOGLE_METHOD = { text_pro: 'searchText', text_ent_atm: 'searchText', details_ent_atm: 'getPlace', photo: 'getPhoto' }
const GOOGLE_DAY_CAP = Object.fromEntries(Object.entries(GOOGLE_DAILY).map(([k, v]) => [k, Math.floor(v * 0.95)]))
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' })
const dayKey = () => `d:${dayFmt.format(new Date())}` // mesma tabela: "month" guarda o dia com prefixo, sku guarda o método
const addUsage = (key, sku, n, cap) => db.prepare(`INSERT INTO google_usage (month, sku, n) VALUES (?, ?, ?)
    ON CONFLICT (month, sku) DO UPDATE SET n = google_usage.n + excluded.n WHERE google_usage.n + excluded.n <= ? RETURNING n`).get(key, sku, n, cap)
export function googleReserve(sku, n = 1) {
  const cap = GOOGLE_CAP[sku]
  if (!cap) return null
  // atômico: só soma se couber no teto; sem linha de volta = estourou
  const r = addUsage(monthKey(), sku, n, cap)
  if (!r) { console.log({ t: 'google_cap', sku, scope: 'mes' }); emf('saude', { GoogleDenied: 1 }); return { ok: false, used: cap, cap, scope: 'mes' } }
  const method = GOOGLE_METHOD[sku]
  if (method && !addUsage(dayKey(), method, n, GOOGLE_DAY_CAP[method])) {
    // estourou o dia: devolve o que somou no mês
    db.prepare('UPDATE google_usage SET n = n - ? WHERE month = ? AND sku = ?').run(n, monthKey(), sku)
    console.log({ t: 'google_cap', sku, scope: 'dia' })
    emf('saude', { GoogleDenied: 1 })
    return { ok: false, used: Number(r.n) - n, cap, scope: 'dia' }
  }
  return { ok: true, used: Number(r.n), cap }
}
export function googleUsage() {
  const m = monthKey()
  const used = Object.fromEntries(db.prepare('SELECT sku, n FROM google_usage WHERE month = ?').all(m).map((r) => [r.sku, Number(r.n)]))
  const d = dayKey()
  const today = Object.fromEntries(db.prepare('SELECT sku, n FROM google_usage WHERE month = ?').all(d).map((r) => [r.sku, Number(r.n)]))
  return { month: m, skus: Object.fromEntries(Object.entries(GOOGLE_CAP).map(([k, cap]) => [k, { used: used[k] ?? 0, cap, free: GOOGLE_FREE[k] }])),
    day: d.slice(2), daily: Object.fromEntries(Object.entries(GOOGLE_DAY_CAP).map(([k, cap]) => [k, { used: today[k] ?? 0, cap, quota: GOOGLE_DAILY[k] }])) }
}

/** some com o conteúdo denunciado (até a curadoria decidir) */
function hideTarget(kind, target, why) {
  db.prepare('INSERT OR IGNORE INTO hidden (kind, target_id, why, at) VALUES (?, ?, ?, ?)').run(kind, target, why.slice(0, 80), Date.now())
  if (kind === 'review') db.prepare("UPDATE reviews SET status = 'oculta', motivo = ? WHERE id = ? AND status = 'ok'").run(why.slice(0, 40), target)
}
function reportedText(kind, id) {
  const r = kind === 'review' ? db.prepare('SELECT note t FROM reviews WHERE id = ?').get(id)
    : kind === 'message' ? db.prepare('SELECT text t FROM messages WHERE id = ?').get(id)
    : kind === 'chat' ? db.prepare('SELECT text t FROM group_messages WHERE id = ?').get(id)
    : kind === 'suggestion' ? db.prepare('SELECT comment t FROM suggestions WHERE id = ?').get(id) : null
  const t = String(r?.t ?? '').trim()
  return t.length >= 2 ? t : null
}

export function handleApi(method, path, req, body) {
  const device = str(req.headers['x-device'], 40)
  const write = method === 'POST'
  if (write && !RE.device.test(device)) return bad('device')
  const now = Date.now()
  let m

  // primeira sessão do aparelho (o app pede ao abrir); aparelho que já tem sessão precisa do token ou do login Google
  if (method === 'POST' && path === '/api/session/start') {
    if (!RE.device.test(device)) return bad('device')
    if (db.prepare('SELECT 1 FROM sessions WHERE device = ? LIMIT 1').get(device)) return bad('has_session', 409)
    return ok({ token: newSession(device) })
  }
  if (method === 'POST' && path === '/api/google/reserve') {
    // testes automáticos (E2E, auditoria: navegador headless ou conta "E2E …") não gastam a cota do Google:
    // três rodadas da auditoria tinham esgotado a cota diária de buscas e as fotos sumiram pra todo mundo
    const ua = String(req.headers['user-agent'] ?? '')
    if (/HeadlessChrome|Playwright/i.test(ua) || /^\[?E2E\]?/.test(userName(device) ?? '')) return ok({ ok: false, used: 0, cap: 0, test: true })
    const sku = String(body.sku ?? ''), n = Math.max(1, Math.min(20, int(body.n, 1)))
    const r = googleReserve(sku, n)
    return r ? ok(r) : bad('sku')
  }
  if (method === 'GET' && path === '/api/google/usage') return ok(googleUsage())
  if (method === 'GET' && path === '/api/health') return ok({ ok: true, db: true, at: now, profileEpoch: Number(db.prepare("SELECT v FROM meta WHERE k = 'profile_epoch'").get()?.v ?? 0) })
  if (/^\/api\/(me|reviews|ratings|groups)\b|^\/api\/places\/[^/]+\/reviews$/.test(path)) {
    if (!RE.device.test(device)) return bad('device')
    const out = handlePeople(method, path, body, device, now)
    if (out) return out
  }
  {
    const out = handleBacklog(method, path, req, body, device, now)
    if (out) return out
  }

  /* ---- catálogo comunitário ---- */
  if (method === 'GET' && path === '/api/places') {
    q.expireCoords.run(now - 30 * 86_400_000)
    return ok(q.okPlaces.all().map((r) => parse(r.snap)))
  }
  // quando cada lugar curado foi curado/revisado por último, e o último veredito (vale pros da comunidade e os do app)
  if (method === 'GET' && path === '/api/places/curation') {
    const out = {}
    for (const r of db.prepare("SELECT id, at, reviewed_at FROM places WHERE status = 'ok'").all()) out[r.id] = { at: r.at, n: 0 }
    for (const r of db.prepare(`SELECT l.place_id id, l.verdict, l.note, l.at, l.device, (SELECT COUNT(*) FROM curation_log x WHERE x.place_id = l.place_id) n
        FROM curation_log l WHERE l.at = (SELECT MAX(at) FROM curation_log y WHERE y.place_id = l.place_id)`).all()) {
      out[r.id] = { at: r.at, verdict: r.verdict, note: r.note ?? undefined, n: r.n, by: userName(r.device) ?? 'curador' }
    }
    return ok(out)
  }
  // recurar: curador revisita o lugar. mantem = renova por 12 meses; mudou = renova com observação;
  // piorou/fechou = sai da curadoria (lugar da comunidade vira recusado; do catálogo do app fica marcado e some das listas)
  if ((m = path.match(/^\/api\/places\/([^/]+)\/recurate$/)) && write) {
    if (!isCurator(req)) return bad('curador', 403)
    if (!RE.place.test(m[1])) return bad('place')
    const verdict = ['mantem', 'mudou', 'piorou', 'fechou'].includes(body.verdict) ? body.verdict : null
    if (!verdict) return bad('verdict')
    const note = str(body.note, 200).trim() || null
    db.prepare('INSERT INTO curation_log (id, place_id, device, verdict, note, at) VALUES (?, ?, ?, ?, ?, ?)').run(`c-${randomBytes(6).toString('hex')}`, m[1], device, verdict, note, now)
    if (verdict === 'piorou' || verdict === 'fechou') q.setPlace.run('recusado', now, m[1])
    else db.prepare('UPDATE places SET reviewed_at = ? WHERE id = ?').run(now, m[1])
    return ok({ ok: true, at: now, verdict })
  }
  if ((m = path.match(/^\/api\/places\/([^/]+)\/curation$/)) && method === 'GET') {
    if (!RE.place.test(m[1])) return bad('place')
    return ok(db.prepare('SELECT verdict, note, at, device FROM curation_log WHERE place_id = ? ORDER BY at DESC LIMIT 10').all(m[1]).map((r) => ({ verdict: r.verdict, note: r.note, at: r.at, by: userName(r.device) ?? 'curador' })))
  }
  if (method === 'GET' && path === '/api/places/review') {
    if (!isCurator(req)) return bad('admin', 401)
    return ok(q.reviewPlaces.all().map((r) => ({ place: parse(r.snap), comment: r.comment, status: r.status, motivo: r.motivo, at: r.at, uses: r.uses })))
  }
  if ((m = path.match(/^\/api\/places\/(g-[A-Za-z0-9_-]{5,120}|o-[nwr]\d{1,14})\/status$/)) && write) {
    if (!isCurator(req)) return bad('admin', 401)
    const status = ['ok', 'recusado'].includes(body.status) ? body.status : null
    if (!status) return bad('status')
    const upd = q.setPlace.run(status, now, m[1])
    return upd.changes ? ok({ ok: true }) : bad('not_found', 404)
  }

  // eventos aprovados = publicados pra todo mundo (substitui o eventos.json manual)
  if (write && path === '/api/push/subscribe') {
    const ep = String(body.endpoint ?? '')
    if (!/^https:\/\/[^\s]{10,500}$/.test(ep) || !/^[A-Za-z0-9_-]{40,120}$/.test(String(body.keys?.p256dh)) || !/^[A-Za-z0-9_-]{10,40}$/.test(String(body.keys?.auth))) return bad('push')
    db.prepare('INSERT OR REPLACE INTO push_subs (endpoint, device, p256dh, auth, at) VALUES (?, ?, ?, ?, ?)').run(ep, device, body.keys.p256dh, body.keys.auth, now)
    return ok({ ok: true })
  }
  if (write && path === '/api/push/unsubscribe') { dropPushSub(String(body.endpoint ?? '')); return ok({ ok: true }) }
  if (write && path === '/api/examples') {
    const text = str(body.text, 300).trim()
    if (text.length < 4 || !validEx(body.final) || !validEx(body.ai)) return bad('example')
    const unmet = (Array.isArray(body.unmet) ? body.unmet : []).map((u) => str(u, 30)).slice(0, 8)
    db.prepare('INSERT OR REPLACE INTO examples (id, device, text, tokens, ai, final, corrected, unmet, engine, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(`x-${randomBytes(6).toString('hex')}`, device, text, toks(text).join(' '), JSON.stringify(body.ai), JSON.stringify(body.final), body.corrected ? 1 : 0, JSON.stringify(unmet), str(body.engine, 10), now)
    return ok({ ok: true })
  }
  if (method === 'GET' && path === '/api/events') return ok(q.published.all().map((r) => ({ ...parse(r.data), status: 'aprovado' })))

  if (write && path === '/api/requests') {
    const id = str(body.id, 30)
    if (!RE.request.test(id) || typeof body.text !== 'string') return bad('request')
    const data = json({
      text: str(body.text, 400), criteria: body.criteria, optionIds: (body.optionIds ?? []).filter((x) => RE.place.test(String(x))).slice(0, 6),
      times: (body.times ?? []).map((t) => str(t, 20)).slice(0, 4), author: { name: str(body.author?.name, 40), hue: int(body.author?.hue) },
      eventId: RE.place.test(String(body.eventId ?? '')) ? body.eventId : undefined,
      places: (Array.isArray(body.places) ? body.places : []).slice(0, 6).map(snap).filter(Boolean),
    }, 12000)
    if (!data) return bad('too_large', 413)
    const ins = q.insReq.run(id, data, device, int(body.createdAt, now))
    if (!ins.changes) {
      // o autor pode atualizar (ex.: novas opções); os outros não. Resumos de lugares se juntam (não somem)
      const prev = parse(q.getReq.get(id)?.data ?? 'null')
      const next = parse(data)
      if (prev?.removed?.length) { next.removed = prev.removed; next.optionIds = next.optionIds.filter((x) => !prev.removed.includes(x)) }
      if (prev?.places?.length) {
        const have = new Set(next.places.map((p) => p[0]))
        next.places = [...next.places, ...prev.places.filter((p) => !have.has(p[0]))].slice(-8)
      }
      q.updReq.run(JSON.stringify(next), id, device)
    }
    // turma: reaproveita a indicada (se o autor é membro) ou cria uma nova com o autor
    const cur = q.getReq.get(id)
    let groupId = cur.group_id
    if (cur.author_device === device) {
      const want = RE_GROUP.test(String(body.groupId ?? '')) && qp.member.get(body.groupId, device) ? body.groupId : null
      if (want && want !== groupId) groupId = want
      if (!groupId) { groupId = `t-${randomBytes(8).toString('hex').slice(0, 10)}`; qp.insGroup.run(groupId, null, device, now, now) }
      q.setGroup.run(groupId, id)
      qp.addMember.run(groupId, device, str(body.author?.name, 40) || 'Alguém', int(body.author?.hue, 82), now, now)
      if (ins.changes || want) if (!db.prepare('SELECT 1 FROM group_messages WHERE group_id = ? AND ref = ?').get(groupId, id)) groupNote(groupId, `Nova votação: “${str(body.text, 120)}”`, id)
      qp.touchGroup.run(now, groupId)
    }
    return ok({ ok: true, groupId })
  }

  // votações de outras pessoas em que este aparelho (ou a conta Google dele) participou: segue a pessoa de celular em celular
  // meus pedidos (pra outro celular da mesma conta montar a lista)
  if (method === 'GET' && path === '/api/requests/mine') {
    return ok(db.prepare('SELECT id, created_at FROM requests WHERE author_device = ? ORDER BY created_at DESC LIMIT 50').all(device).map((r) => ({ id: r.id, createdAt: r.created_at })))
  }
  if (method === 'GET' && path === '/api/invites') {
    const ids = db.prepare(`SELECT DISTINCT request_id id FROM (
        SELECT request_id FROM votes WHERE device = ? UNION SELECT request_id FROM slots WHERE device = ?
        UNION SELECT request_id FROM rsvps WHERE device = ? UNION SELECT request_id FROM messages WHERE device = ?)`).all(device, device, device, device).map((x) => x.id)
    const out = []
    for (const id of ids) {
      const r = q.getReq.get(id)
      if (r && r.author_device !== device) out.push({ id, createdAt: r.created_at })
    }
    return ok(out.sort((a, b) => b.createdAt - a.createdAt).slice(0, 30))
  }

  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})$/)) && method === 'GET') {
    const s = requestState(m[1], device)
    return s ? ok(s) : bad('not_found', 404)
  }

  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/votes$/)) && write) {
    if (!canVoteIn(q.getReq.get(m[1]), device)) return bad('so_amigos', 403)
    if (!q.getReq.get(m[1])) return bad('not_found', 404)
    const kind = body.kind === 'time' ? 'time' : 'place'
    const value = str(body.value, 60)
    if (!value || (kind === 'place' && !RE.place.test(value))) return bad('vote')
    q.vote.run(m[1], device, kind, value, str(body.voter, 40) || 'Alguém', now)
    joinGroupOf(m[1], device, body.voter, body.hue)
    {
      const r = q.getReq.get(m[1])
      if (r && r.author_device !== device) notify({ to: [r.author_device], key: `v-${m[1]}`, title: 'Voto novo no seu rolê', body: `${str(body.voter, 40) || 'Alguém'} votou${kind === 'place' ? ` em ${placeNameIn(r, value) ?? 'uma opção'}` : ` no horário ${value}`}`, url: `pedido/${m[1]}` })
    }
    return ok({ ok: true })
  }

  // vários horários por pessoa (disponibilidade): marca/desmarca um horário
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/slots$/)) && write) {
    if (!canVoteIn(q.getReq.get(m[1]), device)) return bad('so_amigos', 403)
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    const slot = str(body.slot, 40).trim()
    if (!slot) return bad('slot')
    if (body.on === false) db.prepare('DELETE FROM slots WHERE request_id = ? AND device = ? AND slot = ?').run(m[1], device, slot)
    else {
      if (db.prepare('SELECT COUNT(*) n FROM slots WHERE request_id = ? AND device = ?').get(m[1], device).n >= 12) return bad('too_many')
      db.prepare('INSERT OR REPLACE INTO slots (request_id, device, slot, voter, at) VALUES (?, ?, ?, ?, ?)').run(m[1], device, slot, str(body.voter, 40) || 'Alguém', now)
      joinGroupOf(m[1], device, body.voter, body.hue)
    }
    // compatibilidade: o voto de horário antigo (um por pessoa) sai, a disponibilidade manda
    db.prepare("DELETE FROM votes WHERE request_id = ? AND device = ? AND kind = 'time'").run(m[1], device)
    return ok({ ok: true })
  }
  // presença no rolê fechado
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/rsvp$/)) && write) {
    if (!canVoteIn(q.getReq.get(m[1]), device)) return bad('so_amigos', 403)
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    const status = ['vou', 'talvez', 'nao'].includes(body.status) ? body.status : null
    if (!status) return bad('status')
    const voter = str(body.voter, 40) || 'Alguém'
    db.prepare('INSERT OR REPLACE INTO rsvps (request_id, device, status, voter, at) VALUES (?, ?, ?, ?, ?)').run(m[1], device, status, voter, now)
    joinGroupOf(m[1], device, voter, body.hue)
    if (r.author_device !== device) notify({ to: [r.author_device], key: `rsvp-${m[1]}`, title: status === 'vou' ? `${voter} vai no rolê` : status === 'talvez' ? `${voter} talvez vá` : `${voter} não vai`, body: 'Veja quem confirmou', url: `r/${m[1]}` })
    return ok({ ok: true })
  }
  // recado pra turma toda (fica na votação e chega como aviso no celular de quem participou)
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/messages$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (!canVoteIn(r, device)) return bad('so_amigos', 403)
    const text = str(body.text, 280).trim()
    if (!text) return bad('text')
    if (/https?:\/\/|www\.|\b\d{4,5}-?\d{4}\b/i.test(text)) return bad('link_ou_telefone')
    if (db.prepare('SELECT COUNT(*) n FROM messages WHERE request_id = ? AND device = ? AND at > ?').get(m[1], device, now - 60_000).n >= 5) return bad('rate_limited', 429)
    const voter = str(body.voter, 40) || 'Alguém'
    const id = `msg-${randomBytes(6).toString('hex')}`
    db.prepare('INSERT INTO messages (id, request_id, device, voter, text, at) VALUES (?, ?, ?, ?, ?, ?)').run(id, m[1], device, voter, text, now)
    notify({ to: participantsOf(m[1]).filter((d) => d !== device), key: `msg-${m[1]}`, title: `${voter} no rolê`, body: text.slice(0, 120), url: `r/${m[1]}` })
    return ok({ ok: true, id })
  }
  // fotos do rolê, guardadas no disco do servidor (data/photos/<pedido>/<foto>.jpg) e servidas em /media/
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/photos$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (!participantsOf(m[1]).includes(device)) return bad('not_participant', 403)
    const buf = Buffer.from(String(body.data ?? '').replace(/^data:image\/jpeg;base64,/, ''), 'base64')
    if (buf.length < 2000 || buf.length > 1_600_000 || buf[0] !== 0xff || buf[1] !== 0xd8) return bad('photo')
    if (db.prepare('SELECT COUNT(*) n FROM photos WHERE request_id = ?').get(m[1]).n >= 40) return bad('too_many')
    if ((db.prepare('SELECT SUM(bytes) b FROM photos').get().b ?? 0) + buf.length > PHOTO_CAP) return bad('disk_full', 507)
    const id = `ph-${randomBytes(6).toString('hex')}`
    blob.put(`photos/${m[1]}/${id}.jpg`, buf)
    const voter = str(body.voter, 40) || 'Alguém'
    db.prepare('INSERT INTO photos (id, request_id, device, voter, bytes, at) VALUES (?, ?, ?, ?, ?, ?)').run(id, m[1], device, voter, buf.length, now)
    // a pessoa autorizou mostrar na ficha do lugar escolhido: vira foto da comunidade (passa pela nota da IA)
    if (body.toPlace === true && r.decided_place) addPlacePhoto(r.decided_place, 'comunidade', device, buf)
    notify({ to: participantsOf(m[1]).filter((d) => d !== device), key: `ph-${m[1]}`, title: `${voter} pôs fotos do rolê`, body: 'Veja o álbum da turma', url: `r/${m[1]}` })
    return ok({ ok: true, id })
  }
  if ((m = path.match(/^\/api\/photos\/(ph-[a-f0-9]{12})\/delete$/)) && write) {
    const p = db.prepare('SELECT device FROM photos WHERE id = ?').get(m[1])
    if (!p) return bad('not_found', 404)
    if (p.device !== device && !isCurator(req)) return bad('not_owner', 403)
    removePhoto(m[1])
    return ok({ ok: true })
  }

  // vídeos do TikTok na ficha: só o id do vídeo (o player oficial carrega o resto); 1 por pessoa por lugar, denunciável
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/videos$/))) {
    if (method === 'GET') return ok(db.prepare("SELECT id, video_id AS videoId, url, device, at FROM place_videos WHERE place_id = ? AND id NOT IN (SELECT target_id FROM hidden WHERE kind = 'video') ORDER BY at DESC LIMIT 6").all(m[1])
      .map((v) => ({ id: v.id, videoId: v.videoId, url: v.url, mine: v.device === device, by: userName(v.device) ?? 'Alguém', at: v.at })))
    if (!write) return bad('method', 405)
    if (!qp.getUser.get(device)) return bad('perfil', 403)
    if (!RE.place.test(m[1])) return bad('place')
    if (body.remove) { db.prepare('DELETE FROM place_videos WHERE place_id = ? AND device = ?').run(m[1], device); return ok({ ok: true }) }
    const u = str(body.url, 300).match(/^https:\/\/(?:www\.)?tiktok\.com\/@([A-Za-z0-9_.]{1,40})\/video\/(\d{8,25})/)
    if (!u) return bad('link')
    if (db.prepare('SELECT COUNT(*) n FROM place_videos WHERE device = ? AND at > ?').get(device, now - 86_400_000).n >= 10) return bad('rate_limited', 429)
    db.prepare('DELETE FROM place_videos WHERE place_id = ? AND device = ?').run(m[1], device)
    db.prepare('INSERT OR IGNORE INTO place_videos (id, place_id, video_id, url, device, at) VALUES (?, ?, ?, ?, ?, ?)').run(`pv-${randomBytes(6).toString('hex')}`, m[1], u[2], `https://www.tiktok.com/@${u[1]}/video/${u[2]}`, device, now)
    return ok({ ok: true })
  }
  // fotos do lugar: a casa verificada envia (até 10); a lista pública só traz as aprovadas pela IA, melhores primeiro
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/photos$/)) && method === 'GET') {
    return ok(db.prepare("SELECT id, source, score FROM place_photos WHERE place_id = ? AND status = 'ok' AND id NOT IN (SELECT target_id FROM hidden WHERE kind = 'placephoto') ORDER BY source = 'casa' DESC, score DESC, at DESC LIMIT 12").all(m[1]))
  }
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/photos$/)) && write) {
    const v = db.prepare('SELECT owner_device, status FROM venues WHERE place_id = ?').get(m[1])
    const owner = (v && v.status === 'verificada' && v.owner_device === device) || isAdmin(req)
    const buf = Buffer.from(String(body.data ?? '').replace(/^data:image\/jpeg;base64,/, ''), 'base64')
    if (buf.length < 2000 || buf.length > 1_600_000 || buf[0] !== 0xff || buf[1] !== 0xd8) return bad('photo')
    if (owner) {
      if (db.prepare("SELECT COUNT(*) n FROM place_photos WHERE place_id = ? AND source = 'casa'").get(m[1]).n >= 10) return bad('too_many')
      const id = addPlacePhoto(m[1], 'casa', device, buf)
      return id ? ok({ ok: true, id }) : bad('disk_full', 507)
    }
    // curadoria/comunidade: curador até 10 por lugar, demais até 3; a IA avalia e só as aprovadas aparecem
    const mineN = db.prepare("SELECT COUNT(*) n FROM place_photos WHERE place_id = ? AND device = ? AND source = 'comunidade'").get(m[1], device).n
    if (mineN >= (isCurator(req) ? 10 : 3)) return bad('too_many')
    const id = addPlacePhoto(m[1], 'comunidade', device, buf)
    return id ? ok({ ok: true, id }) : bad('too_many')
  }
  if ((m = path.match(/^\/api\/place-photos\/(pp-[a-f0-9]{12})\/delete$/)) && write) {
    const p = db.prepare('SELECT place_id, device FROM place_photos WHERE id = ?').get(m[1])
    if (!p) return bad('not_found', 404)
    const v = db.prepare('SELECT owner_device FROM venues WHERE place_id = ?').get(p.place_id)
    if (p.device !== device && v?.owner_device !== device && !isCurator(req)) return bad('not_owner', 403)
    removePlacePhoto(m[1])
    return ok({ ok: true })
  }
  // fotos da casa na fila: dono vê as próprias com a nota e o motivo da IA
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/photos\/all$/)) && method === 'GET') {
    const v = db.prepare('SELECT owner_device FROM venues WHERE place_id = ?').get(m[1])
    if (v?.owner_device !== device && !isAdmin(req)) return ok(db.prepare('SELECT id, source, score, reason, status FROM place_photos WHERE place_id = ? AND device = ? ORDER BY at DESC').all(m[1], device))
    return ok(db.prepare('SELECT id, source, score, reason, status FROM place_photos WHERE place_id = ? ORDER BY at DESC').all(m[1]))
  }

  // prazo da votação (só o autor); quando vence, o autor recebe um aviso pra fechar
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/deadline$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (r.author_device !== device) return bad('not_author', 403)
    const at = body.closesAt == null ? null : int(body.closesAt, 0)
    if (at !== null && (at < now || at > now + 14 * 86_400_000)) return bad('closesAt')
    db.prepare('UPDATE requests SET closes_at = ?, close_notified = NULL WHERE id = ?').run(at, m[1])
    return ok({ ok: true })
  }

  // o autor monta a votação: tira opção ou põe lugar que a IA não sugeriu
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/options$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (r.author_device !== device) return bad('not_author', 403)
    const data = parse(r.data)
    const placeId = str(body.placeId, 60)
    if (!RE.place.test(placeId)) return bad('place')
    data.removed = (data.removed ?? []).filter((x) => x !== placeId)
    if (body.action === 'remove') {
      if (data.optionIds.length <= 2 && data.optionIds.includes(placeId)) return bad('min_2', 409)
      data.optionIds = data.optionIds.filter((x) => x !== placeId)
      data.removed = [...data.removed, placeId].slice(-30)
      db.prepare("DELETE FROM votes WHERE request_id = ? AND kind = 'place' AND value = ?").run(m[1], placeId)
    } else {
      const ext = placeId.startsWith('g-') || placeId.startsWith('o-')
      const ps = ext ? snap(body.place) : null
      if (ext && (!ps || ps[0] !== placeId)) return bad('place_snapshot')
      if (!data.optionIds.includes(placeId)) {
        if (data.optionIds.length >= 6) return bad('max_6', 409)
        data.optionIds = [...data.optionIds, placeId]
      }
      if (ps) data.places = [...(data.places ?? []).filter((p) => p[0] !== placeId), ps].slice(-8)
    }
    db.prepare('UPDATE requests SET data = ? WHERE id = ?').run(JSON.stringify(data), m[1])
    return ok({ ok: true, optionIds: data.optionIds })
  }
  // quem pode votar (qualquer um com o link / só amigos e a turma)
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/settings$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (r.author_device !== device) return bad('not_author', 403)
    if (typeof body.reprompt === 'boolean') {
      const data = parse(r.data)
      data.repromptOff = !body.reprompt
      db.prepare('UPDATE requests SET data = ? WHERE id = ?').run(JSON.stringify(data), m[1])
      if (!('voters' in body)) return ok({ ok: true, reprompt: body.reprompt })
    }
    const voters = body.voters === 'amigos' ? 'amigos' : 'link'
    db.prepare('UPDATE requests SET voters = ? WHERE id = ?').run(voters, m[1])
    return ok({ ok: true, voters })
  }
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/suggestions$/)) && write) {
    if (!canVoteIn(q.getReq.get(m[1]), device)) return bad('so_amigos', 403)
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    const placeId = str(body.placeId, 60)
    if (!RE.place.test(placeId)) return bad('place')
    const by = str(body.by, 40).trim() || 'Alguém'
    const id = `rs-${randomBytes(5).toString('hex')}`
    const ext = placeId.startsWith('g-') || placeId.startsWith('o-')
    const ps = ext ? snap(body.place) : null
    if (ext && (!ps || ps[0] !== placeId)) return bad('place_snapshot')
    const ins = q.sug.run(id, m[1], placeId, by, str(body.comment, 200) || 'Sugeri esse aqui!', int(body.hue, 200), device, now, ps ? JSON.stringify(ps) : null)
    // a sugestão vira opção da votação pra todo mundo (máx. 6 opções; as mais antigas da IA saem primeiro)
    const data = parse(r.data)
    data.removed = (data.removed ?? []).filter((x) => x !== placeId)
    // abre vaga sem tirar opção com voto (antes saía a mais antiga, mesmo votada)
    if (!data.optionIds.includes(placeId) && makeRoom(data, m[1], 1)) {
      data.optionIds = [...data.optionIds, placeId]
      if (ps) data.places = [...(data.places ?? []).filter((p) => p[0] !== placeId), ps].slice(-12)
      db.prepare('UPDATE requests SET data = ? WHERE id = ?').run(JSON.stringify(data), m[1])
    }
    joinGroupOf(m[1], device, by, body.hue)
    if (r.author_device !== device) notify({ to: [r.author_device], key: `s-${m[1]}`, title: 'Sugestão nova no seu rolê', body: `${by} sugeriu ${ps?.[1] ?? 'um lugar'}`, url: `pedido/${m[1]}` })
    return ok({ ok: true, duplicate: !ins.changes })
  }

  // "pedir outra coisa": alguém da turma pede um ajuste ("mais barato"), a IA (no aparelho) acha lugares novos e a pessoa
  // escolhe 1 ou 2 pra entrar na votação. Fica o rastro (quem pediu o quê) e todo mundo é avisado.
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/reprompt$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (!canVoteIn(r, device)) return bad('so_amigos', 403)
    if (r.decided_place) return bad('fechado', 409)
    const data = parse(r.data)
    if (data.repromptOff) return bad('desligado', 409)
    const text = str(body.text, 120).trim().replace(/\s+/g, ' ')
    if (text.length < 3) return bad('text')
    const by = str(body.by, 40).trim() || userName(device) || 'Alguém'
    const me = pseudo(device)
    const reps = data.reprompts ?? []
    if (reps.filter((x) => x.pid === me).length >= 3 && r.author_device !== device) return bad('limite_pessoa', 429)
    if (reps.length >= 10) return bad('limite_votacao', 429)
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 2)
    if (!items.length) return bad('items')
    const added = [], full = []
    for (const it of items) {
      const placeId = str(it?.placeId, 60)
      if (!RE.place.test(placeId) || data.optionIds.includes(placeId)) continue
      const ext = placeId.startsWith('g-') || placeId.startsWith('o-')
      const ps = ext ? snap(it.place) : null
      if (ext && (!ps || ps[0] !== placeId)) return bad('place_snapshot')
      q.sug.run(`rs-${randomBytes(5).toString('hex')}`, m[1], placeId, by, `Pedido da turma: “${text}”`, int(body.hue, 200), device, now, ps ? JSON.stringify(ps) : null)
      if (ps) data.places = [...(data.places ?? []).filter((p) => p[0] !== placeId), ps].slice(-12)
      data.removed = (data.removed ?? []).filter((x) => x !== placeId)
      if (makeRoom(data, m[1], 1)) { data.optionIds = [...data.optionIds, placeId]; added.push(placeId) } else full.push(placeId)
    }
    if (!added.length && !full.length) return bad('items')
    const nameOf = (id) => (data.places ?? []).find((p) => p[0] === id)?.[1] ?? 'um lugar'
    data.reprompts = [...reps, { pid: me, by, text, at: now, added, full }]
    db.prepare('UPDATE requests SET data = ? WHERE id = ?').run(JSON.stringify(data), m[1])
    joinGroupOf(m[1], device, by, body.hue)
    // avisa a autora e quem já votou (menos quem pediu)
    const voters = db.prepare('SELECT DISTINCT device FROM votes WHERE request_id = ?').all(m[1]).map((x) => x.device)
    const to = [...new Set([r.author_device, ...voters])].filter((d) => d !== device)
    const names = added.map(nameOf).join(' e ')
    notify({ to, from: device, key: `rp-${m[1]}`, title: `${by} pediu “${text.slice(0, 40)}”`,
      body: added.length ? `Entrou na votação: ${names}` : `A votação está cheia: ${r.author_device === device ? 'tire uma opção' : 'a autora decide o que trocar'}`, url: `r/${m[1]}` })
    if (full.length && r.author_device !== device) notify({ to: [r.author_device], from: device, key: `rpf-${m[1]}`, title: 'Votação cheia', body: `${by} queria pôr ${full.map(nameOf).join(' e ')}. Tire uma opção pra entrar.`, url: `pedido/${m[1]}` })
    groupNote(r.group_id, `${by} pediu “${text.slice(0, 60)}”${added.length ? ` e pôs ${names} na votação` : ''}`, m[1])
    return ok({ ok: true, added, full, optionIds: data.optionIds })
  }

  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/delete$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return ok({ ok: true })
    if (r.author_device !== device) return bad('not_author', 403)
    db.prepare('DELETE FROM votes WHERE request_id = ?').run(m[1])
    db.prepare('DELETE FROM suggestions WHERE request_id = ?').run(m[1])
    // nada do pedido fica pra trás: horários, presença, recados, fotos (inclusive os arquivos) e o recado no chat da turma
    for (const t of ['slots', 'rsvps', 'messages', 'approvals', 'avail']) db.prepare(`DELETE FROM ${t} WHERE request_id = ?`).run(m[1])
    for (const ph of db.prepare('SELECT id FROM photos WHERE request_id = ?').all(m[1])) removePhoto(ph.id)
    db.prepare('DELETE FROM group_messages WHERE ref = ?').run(m[1])
    db.prepare('DELETE FROM inbox WHERE url LIKE ?').run(`%${m[1]}`)
    db.prepare('DELETE FROM requests WHERE id = ?').run(m[1])
    return ok({ ok: true })
  }
  // reabrir a votação (só a autora, até o horário combinado): volta pra votação e avisa a turma
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/reopen$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (r.author_device !== device) return bad('not_author', 403)
    if (!r.decided_place) return ok({ ok: true })
    const at = slotAt(r.decided_time, r.decided_at)
    if (at && at < now) return bad('ja_passou', 409)
    db.prepare('UPDATE requests SET decided_place = NULL, decided_time = NULL, decided_at = NULL, review_notified = NULL, reopened_at = ? WHERE id = ?').run(now, m[1])
    groupNote(r.group_id, 'Votação reaberta: dá pra votar de novo', m[1])
    notify({ to: participantsOf(m[1]).filter((d) => d !== device), key: `reo-${m[1]}`, title: 'Votação reaberta', body: `${userName(device) ?? 'A organizadora'} reabriu o rolê: vote de novo se quiser`, url: `r/${m[1]}` })
    return ok({ ok: true })
  }
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/decide$/)) && write) {
    const placeId = str(body.placeId, 60)
    if (!RE.place.test(placeId)) return bad('place')
    { const rr = q.getReq.get(m[1]); const times = parse(rr?.data)?.times ?? []; if (rr && times.length && !body.time) return bad('horario', 409) }
    const upd = q.decide.run(placeId, body.time ? str(body.time, 20) : null, now, m[1], device)
    if (upd.changes) {
      const r = q.getReq.get(m[1])
      const voters = participantsOf(m[1]).filter((d) => d !== device)
      groupNote(r.group_id, `Fechou: ${placeNameIn(r, placeId) ?? 'lugar escolhido'}${body.time ? ` · ${str(body.time, 20)}` : ''}`, m[1])
      notify({ to: voters, key: `d-${m[1]}`, title: 'Fechou o rolê!', body: `${placeNameIn(r, placeId) ?? 'O lugar foi escolhido'}${body.time ? ` · ${str(body.time, 20)}` : ''}`, url: `r/${m[1]}` })
    }
    return upd.changes ? ok({ ok: true }) : bad('not_author', 403)
  }

  /* ---- eventos enviados + curadoria ---- */
  if (write && path === '/api/submissions') {
    const id = str(body.id, 50)
    if (!RE.sub.test(id)) return bad('submission')
    const data = json(body.draft, 6000)
    if (!data) return bad('too_large', 413)
    q.insSub.run(id, data, device, now)
    return ok({ ok: true })
  }
  if (method === 'GET' && path === '/api/submissions/mine') {
    if (!RE.device.test(device)) return bad('device')
    return ok(q.mySubs.all(device))
  }
  if (method === 'GET' && path === '/api/submissions') {
    if (!isCurator(req)) return bad('admin', 401)
    return ok(q.subs.all().map((s) => ({ ...parse(s.data), id: s.id, status: s.status, at: s.at, reviewedAt: s.reviewed_at })))
  }
  if ((m = path.match(/^\/api\/submissions\/(ev-u-[a-z0-9-]{1,40})\/status$/)) && write) {
    if (!isCurator(req)) return bad('admin', 401)
    const status = ['aprovado', 'recusado', 'pendente'].includes(body.status) ? body.status : null
    if (!status) return bad('status')
    const upd = q.setSub.run(status, now, m[1])
    return upd.changes ? ok({ ok: true }) : bad('not_found', 404)
  }
  /* ---------- rede social ---------- */
  // abrir perfil pelo @
  if ((m = path.match(/^\/api\/people\/by-handle\/([A-Za-z0-9_.]{2,30})$/)) && method === 'GET') {
    const u = db.prepare('SELECT device FROM users WHERE handle = ?').get(slugHandle(m[1]))
    return u && !(device && isBlocked(device, u.device)) ? ok({ pid: pseudo(u.device) }) : bad('not_found', 404)
  }
  // caixa de notificações
  if (method === 'GET' && path === '/api/inbox') {
    if (!RE.device.test(device)) return bad('device')
    const items = db.prepare('SELECT id, kind, title, body, url, actor, at, read FROM inbox WHERE device = ? ORDER BY at DESC LIMIT 60').all(device)
    return ok({ unread: items.filter((x) => !x.read).length, items: items.map((x) => ({ ...x, read: !!x.read })) })
  }
  if (method === 'POST' && path === '/api/inbox/read') {
    if (body.id) db.prepare('UPDATE inbox SET read = 1 WHERE device = ? AND id = ?').run(device, str(body.id, 40))
    else db.prepare('UPDATE inbox SET read = 1 WHERE device = ?').run(device)
    return ok({ ok: true })
  }
  // busca de pessoas por nome (só quem tem cadastro; sem e-mail; bloqueados não aparecem)
  if (method === 'GET' && path === '/api/people') {
    const raw = (new URL(req.url, 'http://x').searchParams.get('q') ?? '').trim()
    const byAt = raw.startsWith('@')
    const q = normTxt(raw.replace(/^@/, '')).trim(), h = slugHandle(raw)
    if (q.length < 2) return ok([])
    const out = []
    // @ exato primeiro, depois começo do @, depois nome
    // usa os índices (@ exato/prefixo, começo do nome) e só depois o "contém", sempre com teto
    const esc = (x) => x.replace(/[%_\\]/g, (c) => `\\${c}`)
    const pick = (where, ...args) => db.prepare(`SELECT device, data, hood, handle FROM users WHERE consent_at > 0 AND ${where} LIMIT 60`).all(...args)
    const seen = new Set()
    const rows = [
      ...(h ? pick('handle = ?', h) : []),
      ...(h ? pick("handle LIKE ? ESCAPE '\\'", `${esc(h)}%`) : []),
      ...(!byAt ? pick("(name_norm LIKE ? ESCAPE '\\' OR name_norm LIKE ? ESCAPE '\\')", `${esc(q)}%`, `% ${esc(q)}%`) : []),
      ...(h ? pick("handle LIKE ? ESCAPE '\\'", `%${esc(h)}%`) : []),
    ].filter((u) => !seen.has(u.device) && seen.add(u.device))
      .map((u) => ({ u, rank: u.handle === h ? 0 : (u.handle ?? '').startsWith(h) && h ? 1 : !byAt && normTxt(parse(u.data)?.name ?? '').includes(q) ? 2 : (u.handle ?? '').includes(h) && h ? 3 : 9 }))
      .filter((x) => x.rank < 9).sort((a, b) => a.rank - b.rank)
    for (const { u } of rows) {
      const p = parse(u.data) ?? {}
      if (u.device === device || (device && isBlocked(device, u.device))) continue
      const rep = reputationOf(u.device)
      out.push({ pid: pseudo(u.device), handle: u.handle ? `@${u.handle}` : null, photo: avatarVersion(u.device), name: p.name ?? 'Alguém', hue: p.hue ?? 200, hood: u.hood, reputation: rep, curator: curatorChip(u.device), relation: device ? relation(device, u.device) : 'nenhuma' })
      if (out.length >= 20) break
    }
    return ok(out)
  }
  if ((m = path.match(/^\/api\/people\/(u-[a-f0-9]{16})$/)) && method === 'GET') {
    const dev = deviceOfPseudo(m[1])
    if (!dev || isBlocked(dev, device)) return bad('not_found', 404)
    const u = qp.getUser.get(dev)
    const p = parse(u?.data ?? 'null') ?? {}
    const rel = device ? relation(device, dev) : 'nenhuma'
    const friends = rel === 'amigos' || dev === device
    return ok({
      pid: m[1], handle: handleOf(dev), name: p.name ?? 'Alguém', hue: p.hue ?? 200, hood: u?.hood ?? null, niches: p.niches ?? [], me: dev === device, relation: rel,
      reputation: reputationOf(dev),
      curator: curatorOf(dev),
      reviews: db.prepare("SELECT place_id, verdict, note, place, at FROM reviews WHERE device = ? AND status = 'ok' ORDER BY at DESC LIMIT 12").all(dev)
        .map((r) => ({ placeId: r.place_id, verdict: r.verdict, note: r.note, name: parse(r.place ?? 'null')?.[1] ?? null, at: r.at })),
      lists: db.prepare('SELECT id, title, places, updated_at FROM lists WHERE device = ? AND (public = 1 OR ?) ORDER BY updated_at DESC').all(dev, friends ? 1 : 0)
        .map((l) => ({ id: l.id, title: l.title, places: parse(l.places) ?? [], updatedAt: l.updated_at })),
      groups: db.prepare("SELECT g.* FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.device = ? AND g.visibility = 'publica' ORDER BY g.updated_at DESC LIMIT 10").all(dev)
        .map((g) => { const ms = qp.members.all(g.id); return { id: g.id, name: g.name || ms.slice(0, 3).map((x) => x.name.split(' ')[0]).join(', '), members: ms.length, member: !!(device && qp.member.get(g.id, device)) } }).filter((g) => g.members >= 2),
      // pedidos e rolês de quem é amigo (ou de mim): abre a votação pelo link, como qualquer convidado
      requests: friends ? db.prepare('SELECT id, data, decided_place, decided_time, created_at FROM requests WHERE author_device = ? ORDER BY created_at DESC LIMIT 12').all(dev).map((x) => {
        const d = parse(x.data) ?? {}
        const place = x.decided_place ? (d.places ?? []).find((p) => Array.isArray(p) && p[0] === x.decided_place)?.[1] ?? null : null
        return { id: x.id, text: str(d.text, 140), decided: !!x.decided_place, place, time: x.decided_time ?? null, at: x.created_at }
      }).filter((x) => !/^\[E2E\]/.test(x.text)) : [],
      photo: avatarVersion(dev),
      friendsCount: db.prepare("SELECT COUNT(*) n FROM friendships WHERE (a = ? OR b = ?) AND status = 'amigos'").get(dev, dev).n,
    })
  }
  if ((m = path.match(/^\/api\/people\/(u-[a-f0-9]{16})\/(add|accept|remove|block|unblock)$/)) && write) {
    if (!qp.getUser.get(device)) return bad('perfil', 403) // precisa de cadastro pra fazer amizade
    const other = deviceOfPseudo(m[1])
    if (!other || other === device) return bad('not_found', 404)
    const [a, b] = [device, other].sort()
    const cur = db.prepare('SELECT status FROM friendships WHERE a = ? AND b = ?').get(a, b)
    if (m[2] === 'block') { db.prepare('INSERT OR REPLACE INTO blocks (device, blocked, at) VALUES (?, ?, ?)').run(device, other, now); db.prepare('DELETE FROM friendships WHERE a = ? AND b = ?').run(a, b); return ok({ ok: true }) }
    if (m[2] === 'unblock') { db.prepare('DELETE FROM blocks WHERE device = ? AND blocked = ?').run(device, other); return ok({ ok: true }) }
    if (m[2] === 'remove') { db.prepare('DELETE FROM friendships WHERE a = ? AND b = ?').run(a, b); return ok({ ok: true }) }
    if (isBlocked(other, device)) return bad('not_found', 404)
    if (m[2] === 'add') {
      if (cur?.status === `pedido:${other}`) {
        // a outra pessoa já tinha pedido: adicionar de volta vira aceitar
        db.prepare("UPDATE friendships SET status = 'amigos', at = ? WHERE a = ? AND b = ?").run(now, a, b)
        notify({ to: [other], from: device, key: `fra-${device}`, title: `${userName(device) ?? 'Alguém'} aceitou sua amizade`, body: 'Agora vocês veem as curadorias um do outro', url: 'amigos' })
        return ok({ ok: true, status: 'amigos' })
      }
      if (cur) return ok({ ok: true, status: relation(device, other) })
      if (db.prepare("SELECT COUNT(*) n FROM friendships WHERE status LIKE 'pedido:%' AND status = ? AND at > ?").get(`pedido:${device}`, now - 86_400_000).n >= 30) return bad('rate_limited', 429)
      db.prepare('INSERT INTO friendships (a, b, status, at) VALUES (?, ?, ?, ?)').run(a, b, `pedido:${device}`, now)
      notify({ to: [other], from: device, key: `fr-${device}`, title: `${userName(device) ?? 'Alguém'} quer ser seu amigo no rolê`, body: 'Aceite pra ver as curadorias e os rolês um do outro', url: 'amigos' })
      return ok({ ok: true, status: 'enviado' })
    }
    if (m[2] === 'accept') {
      if (cur?.status !== `pedido:${other}`) return bad('sem_pedido', 409)
      db.prepare("UPDATE friendships SET status = 'amigos', at = ? WHERE a = ? AND b = ?").run(now, a, b)
      notify({ to: [other], from: device, key: `fra-${device}`, title: `${userName(device) ?? 'Alguém'} aceitou sua amizade`, body: 'Agora vocês veem as curadorias um do outro', url: 'amigos' })
      return ok({ ok: true })
    }
  }
  // "quem leva o quê" compartilhado: a lista vive no servidor e quem abre o link marca o que leva (com cadastro)
  if (write && path === '/api/bring') {
    if (!qp.getUser.get(device)) return bad('perfil', 403)
    if (db.prepare('SELECT COUNT(*) n FROM bring WHERE device = ? AND at > ?').get(device, now - 86_400_000).n >= 20) return bad('rate_limited', 429)
    const items = (Array.isArray(body.items) ? body.items : []).map((x) => str(x, 40).trim()).filter(Boolean).slice(0, 40).map((what) => ({ what, who: null, pid: null, dev: null }))
    const id = `l-${randomBytes(6).toString('hex')}`
    db.prepare('INSERT INTO bring (id, device, title, items, at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, device, str(body.title, 40).trim() || 'Rolê', JSON.stringify(items), now, now)
    return ok({ ok: true, id })
  }
  if ((m = path.match(/^\/api\/bring\/(l-[a-f0-9]{12})(?:\/(claim|add|remove|title))?$/))) {
    const b = db.prepare('SELECT * FROM bring WHERE id = ?').get(m[1])
    if (!b) return bad('not_found', 404)
    const items = parse(b.items) ?? []
    const view = () => ok({ id: b.id, title: b.title, mine: b.device === device, owner: { name: userName(b.device) ?? 'Alguém', pid: pseudo(b.device) }, updatedAt: b.updated_at,
      items: items.map((x, i) => ({ i, what: x.what, who: x.who, pid: x.pid, me: x.dev === device })) })
    if (method === 'GET' && !m[2]) return view()
    if (!write || !m[2]) return bad('method', 405)
    if (!qp.getUser.get(device)) return bad('perfil', 403)
    const i = int(body.i, -1)
    if (m[2] === 'claim') {
      const it = items[i]
      if (!it) return bad('item')
      if (it.dev === device) Object.assign(it, { who: null, pid: null, dev: null }) // desmarcar
      else if (it.dev) return bad('ja_tem', 409)
      else { Object.assign(it, { who: userName(device) ?? 'Alguém', pid: pseudo(device), dev: device }); if (b.device !== device) notify({ to: [b.device], from: device, key: `bring-${b.id}`, title: `${userName(device) ?? 'Alguém'} vai levar ${it.what}`, body: b.title, url: `l/${b.id}` }) }
    } else if (m[2] === 'add') {
      const what = str(body.what, 40).trim()
      if (!what || items.length >= 40) return bad('item')
      items.push({ what, who: null, pid: null, dev: null })
    } else if (m[2] === 'remove') {
      if (b.device !== device || !items[i]) return bad('not_owner', 403)
      items.splice(i, 1)
    } else if (m[2] === 'title') {
      if (b.device !== device) return bad('not_owner', 403)
      b.title = str(body.title, 40).trim() || b.title
      db.prepare('UPDATE bring SET title = ? WHERE id = ?').run(b.title, b.id)
    }
    db.prepare('UPDATE bring SET items = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(items), now, b.id)
    b.updated_at = now
    return view()
  }
  // convite com flyer: o evento vive no servidor e quem abre o link confirma presença (lista de presença do dono)
  if (write && path === '/api/party') {
    if (!qp.getUser.get(device)) return bad('perfil', 403)
    if (db.prepare('SELECT COUNT(*) n FROM parties WHERE device = ? AND at > ?').get(device, now - 86_400_000).n >= 20) return bad('rate_limited', 429)
    const title = str(body.title, 60).trim()
    if (title.length < 2) return bad('title')
    const data = { title, when: str(body.when, 40).trim(), where: str(body.where, 60).trim(), note: str(body.note, 90).trim(), hue: int(body.hue, 82) % 360, theme: str(body.theme, 12) }
    const id = `k-${randomBytes(6).toString('hex')}`
    db.prepare('INSERT INTO parties (id, device, data, at) VALUES (?, ?, ?, ?)').run(id, device, JSON.stringify(data), now)
    return ok({ ok: true, id })
  }
  if (method === 'GET' && path === '/api/party/mine') {
    const rows = db.prepare('SELECT id, data, at FROM parties WHERE device = ? ORDER BY at DESC LIMIT 30').all(device)
    return ok(rows.map((r) => {
      const n = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(plus), 0) p FROM party_guests WHERE party_id = ? AND status = 'vou'").get(r.id)
      return { id: r.id, ...parse(r.data), at: r.at, going: Number(n.n) + Number(n.p) }
    }))
  }
  if ((m = path.match(/^\/api\/party\/(k-[a-f0-9]{12})(?:\/(rsvp|remove))?$/))) {
    const pt = db.prepare('SELECT * FROM parties WHERE id = ?').get(m[1])
    if (!pt) return bad('not_found', 404)
    const mine = pt.device === device
    const view = () => {
      const gs = db.prepare('SELECT device, name, status, plus, at FROM party_guests WHERE party_id = ? ORDER BY at').all(pt.id)
      const count = (s) => gs.filter((g) => g.status === s).reduce((a, g) => a + 1 + Number(g.plus), 0)
      const me = gs.find((g) => g.device === device)
      return ok({ id: pt.id, ...parse(pt.data), at: pt.at, mine, owner: { name: userName(pt.device) ?? 'Alguém', pid: pseudo(pt.device) },
        counts: { vou: count('vou'), talvez: count('talvez'), nao: count('nao') },
        me: me ? { name: me.name, status: me.status, plus: Number(me.plus) } : null,
        // quem confirmou é visível pra todos (só nome); o dono vê também "talvez" e "não vou" e pode tirar alguém
        guests: gs.filter((g) => mine || g.status !== 'nao').map((g) => ({ key: mine ? pseudo(g.device) : undefined, name: g.name, status: g.status, plus: Number(g.plus), me: g.device === device, at: g.at })) })
    }
    if (method === 'GET' && !m[2]) return view()
    if (!write || !m[2]) return bad('method', 405)
    if (m[2] === 'rsvp') {
      const status = ['vou', 'talvez', 'nao'].includes(body.status) ? body.status : null
      if (!status) return bad('status')
      const name = (str(body.name, 40).trim() || userName(device) || '').replace(/\s+/g, ' ')
      if (name.length < 2) return bad('name')
      const had = db.prepare('SELECT status FROM party_guests WHERE party_id = ? AND device = ?').get(pt.id, device)
      if (!had && db.prepare('SELECT COUNT(*) n FROM party_guests WHERE party_id = ?').get(pt.id).n >= 300) return bad('cheio', 409)
      if (!had && db.prepare('SELECT COUNT(*) n FROM party_guests WHERE device = ? AND at > ?').get(device, now - 3_600_000).n >= 30) return bad('rate_limited', 429)
      const plus = Math.max(0, Math.min(5, int(body.plus, 0)))
      db.prepare('INSERT OR REPLACE INTO party_guests (party_id, device, name, status, plus, at) VALUES (?, ?, ?, ?, ?, ?)').run(pt.id, device, name, status, status === 'nao' ? 0 : plus, now)
      if (!mine && status === 'vou' && had?.status !== 'vou') notify({ to: [pt.device], from: device, key: `party-${pt.id}`, title: `${name} confirmou presença`, body: parse(pt.data)?.title ?? 'Seu convite', url: `k/${pt.id}` })
      return view()
    }
    if (m[2] === 'remove') {
      if (!mine) return bad('not_owner', 403)
      const g = db.prepare('SELECT device FROM party_guests WHERE party_id = ?').all(pt.id).find((x) => pseudo(x.device) === str(body.key, 40))
      if (g) db.prepare('DELETE FROM party_guests WHERE party_id = ? AND device = ?').run(pt.id, g.device)
      return view()
    }
  }
  // convite pro app: link pessoal; quem entra por ele vira amigo de quem convidou
  if (write && path === '/api/invites') {
    if (!qp.getUser.get(device)) return bad('perfil', 403)
    let inv = db.prepare('SELECT token FROM invites WHERE device = ?').get(device)
    if (!inv) { inv = { token: randomBytes(8).toString('base64url') }; db.prepare('INSERT INTO invites (token, device, at) VALUES (?, ?, ?)').run(inv.token, device, now) }
    return ok({ ok: true, token: inv.token })
  }
  if ((m = path.match(/^\/api\/invites\/([A-Za-z0-9_-]{8,16})(\/accept)?$/))) {
    const inv = db.prepare('SELECT * FROM invites WHERE token = ?').get(m[1])
    if (!inv || isBlocked(inv.device, device)) return bad('not_found', 404)
    const p = parse(qp.getUser.get(inv.device)?.data ?? 'null') ?? {}
    if (method === 'GET') return ok({ name: p.name ?? 'Alguém', hue: p.hue ?? 200, pid: pseudo(inv.device), handle: handleOf(inv.device), photo: avatarVersion(inv.device), me: inv.device === device, relation: inv.device === device ? 'eu' : relation(device, inv.device) })
    if (write && m[2]) {
      if (!qp.getUser.get(device)) return bad('perfil', 403)
      if (inv.device === device) return ok({ ok: true, self: true })
      const [a, b] = [device, inv.device].sort()
      const cur = db.prepare('SELECT status FROM friendships WHERE a = ? AND b = ?').get(a, b)
      if (cur?.status === 'amigos') return ok({ ok: true, already: true })
      db.prepare("INSERT INTO friendships (a, b, status, at) VALUES (?, ?, 'amigos', ?) ON CONFLICT(a, b) DO UPDATE SET status = 'amigos', at = excluded.at").run(a, b, now)
      db.prepare('UPDATE invites SET uses = uses + 1 WHERE token = ?').run(m[1])
      notify({ to: [inv.device], from: device, key: `inv-${device}`, title: `${userName(device) ?? 'Alguém'} entrou pelo seu convite`, body: 'Agora vocês são amigos no rolê', url: 'amigos' })
      return ok({ ok: true })
    }
  }
  // amigos, pedidos recebidos e feed (avaliações, listas e rolês fechados dos amigos)
  if (method === 'GET' && path === '/api/social') {
    const rows = db.prepare('SELECT a, b, status, at FROM friendships WHERE a = ? OR b = ?').all(device, device)
    const card = (d) => { const p = parse(qp.getUser.get(d)?.data ?? 'null') ?? {}; return { pid: pseudo(d), handle: handleOf(d), photo: avatarVersion(d), name: p.name ?? 'Alguém', hue: p.hue ?? 200, reputation: reputationOf(d) } }
    const other = (r) => (r.a === device ? r.b : r.a)
    const friends = rows.filter((r) => r.status === 'amigos').map(other)
    const incoming = rows.filter((r) => r.status.startsWith('pedido:') && r.status !== `pedido:${device}`).map(other)
    const sent = rows.filter((r) => r.status === `pedido:${device}`).map(other)
    const feed = []
    if (friends.length) {
      const ph = friends.map(() => '?').join(',')
      for (const r of db.prepare(`SELECT device, place_id, verdict, note, place, at FROM reviews WHERE status = 'ok' AND device IN (${ph}) ORDER BY at DESC LIMIT 30`).all(...friends))
        feed.push({ kind: 'review', who: card(r.device), placeId: r.place_id, placeName: parse(r.place ?? 'null')?.[1] ?? null, verdict: r.verdict, note: r.note, at: r.at })
      for (const l of db.prepare(`SELECT id, device, title, places, updated_at FROM lists WHERE device IN (${ph}) ORDER BY updated_at DESC LIMIT 15`).all(...friends))
        feed.push({ kind: 'list', who: card(l.device), listId: l.id, title: l.title, count: (parse(l.places) ?? []).length, at: l.updated_at })
      // pedidos que os amigos criaram e votações em que entraram (sem os de teste)
      for (const r of db.prepare(`SELECT id, author_device, data, created_at FROM requests WHERE author_device IN (${ph}) ORDER BY created_at DESC LIMIT 15`).all(...friends)) {
        const t = parse(r.data)?.text ?? ''
        if (!t.startsWith('[E2E]')) feed.push({ kind: 'request', who: card(r.author_device), requestId: r.id, text: t.slice(0, 120), at: r.created_at })
      }
      for (const v of db.prepare(`SELECT v.request_id, v.device, MAX(v.at) at, r.data FROM votes v JOIN requests r ON r.id = v.request_id WHERE v.device IN (${ph}) AND r.author_device != v.device GROUP BY v.request_id, v.device, r.data ORDER BY at DESC LIMIT 15`).all(...friends)) {
        const t = parse(v.data)?.text ?? ''
        if (!t.startsWith('[E2E]')) feed.push({ kind: 'voted', who: card(v.device), requestId: v.request_id, text: t.slice(0, 120), at: v.at })
      }
      for (const r of db.prepare(`SELECT author_device, decided_place, decided_at, data FROM requests WHERE decided_place IS NOT NULL AND author_device IN (${ph}) ORDER BY decided_at DESC LIMIT 15`).all(...friends)) {
        const d = parse(r.data) ?? {}
        const p = (d.places ?? []).find((x) => Array.isArray(x) && x[0] === r.decided_place)
        feed.push({ kind: 'decided', who: card(r.author_device), placeId: r.decided_place, placeName: p?.[1] ?? null, at: r.decided_at })
      }
    }
    return ok({ friends: friends.map(card), incoming: incoming.map(card), sent: sent.map(card), feed: feed.sort((x, y) => y.at - x.at).slice(0, 40) })
  }
  // listas de curadoria
  if (method === 'POST' && path === '/api/lists') {
    if (!qp.getUser.get(device)) return bad('perfil', 403)
    const title = str(body.title, 60).trim()
    if (!title) return bad('title')
    if (db.prepare('SELECT COUNT(*) n FROM lists WHERE device = ?').get(device).n >= 30) return bad('too_many')
    const id = `ls-${randomBytes(6).toString('hex')}`
    db.prepare('INSERT INTO lists (id, device, title, places, public, at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, device, title, '[]', body.public === false ? 0 : 1, now, now)
    return ok({ ok: true, id })
  }
  if (method === 'GET' && path === '/api/lists/mine') {
    return ok(db.prepare('SELECT id, title, places, public, updated_at FROM lists WHERE device = ? ORDER BY updated_at DESC').all(device).map((l) => ({ id: l.id, title: l.title, places: parse(l.places) ?? [], public: !!l.public, updatedAt: l.updated_at })))
  }
  if ((m = path.match(/^\/api\/lists\/(ls-[a-f0-9]{12})$/)) && method === 'GET') {
    const l = db.prepare('SELECT * FROM lists WHERE id = ?').get(m[1])
    if (!l || (!l.public && l.device !== device && relation(device, l.device) !== 'amigos')) return bad('not_found', 404)
    const p = parse(qp.getUser.get(l.device)?.data ?? 'null') ?? {}
    return ok({ id: l.id, title: l.title, places: parse(l.places) ?? [], public: !!l.public, mine: l.device === device, owner: { pid: pseudo(l.device), name: p.name ?? 'Alguém', hue: p.hue ?? 200 }, updatedAt: l.updated_at })
  }
  if ((m = path.match(/^\/api\/lists\/(ls-[a-f0-9]{12})\/(add|remove|delete)$/)) && write) {
    const l = db.prepare('SELECT * FROM lists WHERE id = ?').get(m[1])
    if (!l || l.device !== device) return bad('not_owner', 403)
    if (m[2] === 'delete') { db.prepare('DELETE FROM lists WHERE id = ?').run(m[1]); return ok({ ok: true }) }
    let places = parse(l.places) ?? []
    const sn = snap(body.place)
    const pid = sn?.[0] ?? str(body.placeId, 120)
    if (!pid) return bad('place')
    places = places.filter((x) => (Array.isArray(x) ? x[0] : x) !== pid)
    if (m[2] === 'add') places = [sn ?? pid, ...places].slice(0, 50)
    db.prepare('UPDATE lists SET places = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(places), now, m[1])
    return ok({ ok: true })
  }
  // ranking de curadores (geral ou por bairro)
  // curadoria: a minha (com badges e progresso) e o ranking de quem cura (só quem tem XP)
  if (method === 'GET' && path === '/api/curator/me') {
    if (!RE.device.test(device)) return bad('device')
    return ok(curatorOf(device))
  }
  if (method === 'GET' && path === '/api/curators') {
    const users = db.prepare('SELECT device, data, hood FROM users WHERE consent_at > 0').all()
    const out = users.map((u) => { const p = parse(u.data) ?? {}; return { pid: pseudo(u.device), name: p.name ?? 'Alguém', hue: p.hue ?? 200, hood: u.hood, handle: handleOf(u.device), photo: avatarVersion(u.device), curator: curatorChip(u.device), me: u.device === device } })
      .filter((x) => x.curator.xp > 0 && !isTestAccount(x.name, x.handle) && !(device && isBlocked(device, deviceOfPseudo(x.pid))))
      .sort((a, b) => b.curator.xp - a.curator.xp).slice(0, 30)
    return ok(out)
  }
  if (method === 'GET' && path === '/api/ranking') {
    const hood = str(new URL(req.url, 'http://x').searchParams.get('hood') ?? '', 40)
    const users = db.prepare('SELECT device, data, hood FROM users WHERE consent_at > 0' + (hood ? ' AND hood = ?' : '')).all(...(hood ? [hood] : []))
    // amigos: você + seus amigos; geral: todos com cadastro. Sem pontos também aparecem (empate fica por último)
    const scope = new URL(req.url, 'http://x').searchParams.get('scope') === 'geral' ? 'geral' : 'amigos'
    const circle = scope === 'amigos' ? new Set([device, ...db.prepare("SELECT a, b FROM friendships WHERE (a = ? OR b = ?) AND status = 'amigos'").all(device, device).map((r) => (r.a === device ? r.b : r.a))]) : null
    const out = users.filter((u) => !circle || circle.has(u.device))
      .map((u) => { const p = parse(u.data) ?? {}; return { pid: pseudo(u.device), name: p.name ?? 'Alguém', hue: p.hue ?? 200, hood: u.hood, handle: handleOf(u.device), photo: avatarVersion(u.device), reputation: reputationOf(u.device), curator: curatorChip(u.device), me: u.device === device } })
      // geral: todo mundo com cadastro, mesmo sem pontos (o sort/slice estava dentro deste comentário e não rodava)
      .filter((x) => !isTestAccount(x.name, x.handle)).sort((a, b) => b.reputation.points - a.reputation.points).slice(0, 100)
    return ok(out)
  }
  // turma pública ou privada (privada: só entra quem recebe o link de uma votação; pública: aparece no perfil dos membros e qualquer um entra)
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/settings$/)) && write) {
    const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(m[1])
    if (!g || !qp.member.get(m[1], device)) return bad('not_member', 403)
    if (!groupAdmin(g, device)) return bad('not_admin', 403)
    const vis = body.visibility === 'publica' ? 'publica' : 'privada'
    db.prepare('UPDATE groups SET visibility = ? WHERE id = ?').run(vis, m[1])
    return ok({ ok: true, visibility: vis })
  }
  // convidar amigo pro grupo (NF29): membro chama um amigo dele pelo perfil/@; entra direto e recebe aviso
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/invite$/)) && write) {
    if (!qp.member.get(m[1], device)) return bad('not_member', 403)
    const other = deviceOfPseudo(str(body.pid, 20))
    if (!other || other === device) return bad('not_found', 404)
    if (relation(device, other) !== 'amigos' || isBlocked(device, other)) return bad('so_amigos', 403)
    if (qp.member.get(m[1], other)) return ok({ ok: true, already: true })
    const u = qp.getUser.get(other); const p = parse(u?.data ?? 'null') ?? {}
    qp.addMember.run(m[1], other, p.name ?? 'Alguém', p.hue ?? 200, now, now)
    qp.touchGroup.run(now, m[1])
    const g = db.prepare('SELECT name FROM groups WHERE id = ?').get(m[1])
    groupNote(m[1], `${userName(device) ?? 'Alguém'} chamou ${p.name ?? 'alguém'} pra turma`)
    notify({ to: [other], from: device, key: `gi-${m[1]}`, title: `${userName(device) ?? 'Alguém'} te chamou pra turma${g?.name ? ` ${g.name}` : ''}`, body: 'Veja os rolês e o chat da turma', url: 'turmas' })
    return ok({ ok: true })
  }
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/join$/)) && write) {
    const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(m[1])
    if (!g || g.visibility !== 'publica') return bad('not_found', 404)
    const u = qp.getUser.get(device)
    if (!u) return bad('perfil', 403)
    if (qp.members.all(m[1]).some((x) => isBlocked(x.device, device))) return bad('not_found', 404)
    const p = parse(u.data) ?? {}
    qp.addMember.run(m[1], device, p.name ?? 'Alguém', p.hue ?? 200, now, now)
    groupNote(m[1], `${p.name ?? 'Alguém'} entrou na turma`)
    return ok({ ok: true })
  }
  // criar turma sem votação: quem cria é o dono (admin) e chama a galera pelo link ou pelos amigos
  if (write && path === '/api/groups') {
    const u = qp.getUser.get(device)
    if (!u) return bad('perfil', 403)
    if (db.prepare('SELECT COUNT(*) n FROM groups WHERE owner_device = ? AND created_at > ?').get(device, now - 86_400_000).n >= 10) return bad('rate_limited', 429)
    const p = parse(u.data) ?? {}
    const id = `t-${randomBytes(5).toString('hex')}`
    qp.insGroup.run(id, str(body.name, 40).trim() || null, device, now, now)
    qp.addMember.run(id, device, p.name ?? 'Alguém', p.hue ?? 200, now, now)
    db.prepare("UPDATE group_members SET role = 'admin' WHERE group_id = ? AND device = ?").run(id, device)
    groupNote(id, `${p.name ?? 'Alguém'} criou a turma`)
    return ok({ ok: true, id })
  }
  // grupo do WhatsApp (chat.whatsapp.com) e trilha (open.spotify.com playlist/álbum): só admin cola, troca ou tira
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/links$/)) && write) {
    const g = qp.getGroup.get(m[1])
    if (!g || !groupAdmin(g, device)) return bad('not_admin', 403)
    const cur = parse(g.links ?? 'null') ?? {}
    const clean = (v, re) => { const t = str(v, 200).trim(); if (!t) return null; try { const u = new URL(t); return re.test(u.hostname + u.pathname) && u.protocol === 'https:' ? `https://${u.hostname}${u.pathname}` : undefined } catch { return undefined } }
    for (const [k, re] of [['wa', /^chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/], ['spotify', /^open\.spotify\.com\/(intl-[a-z-]+\/)?(playlist|album)\/[A-Za-z0-9]{22}$/]]) {
      if (!(k in body)) continue
      const v = clean(body[k], re)
      if (v === undefined) return bad(`link_${k}`)
      if (v) cur[k] = v; else delete cur[k]
    }
    db.prepare('UPDATE groups SET links = ? WHERE id = ?').run(JSON.stringify(cur), m[1])
    if ('spotify' in body && cur.spotify) groupNote(m[1], `${userName(device) ?? 'Alguém'} colocou a trilha da turma`)
    return ok({ ok: true, links: cur })
  }
  // link de convite da turma: qualquer membro pega o link; admin pode trocar (o antigo para de funcionar)
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/link$/)) && write) {
    const g = qp.getGroup.get(m[1])
    if (!g || !qp.member.get(m[1], device)) return bad('not_member', 403)
    let token = g.invite
    if (!token || (body.reset === true && groupAdmin(g, device))) {
      token = randomBytes(9).toString('base64url')
      db.prepare('UPDATE groups SET invite = ? WHERE id = ?').run(token, m[1])
    }
    return ok({ ok: true, token })
  }
  if ((m = path.match(/^\/api\/groups\/by-link\/([A-Za-z0-9_-]{8,20})(\/join)?$/))) {
    const g = db.prepare('SELECT * FROM groups WHERE invite = ?').get(m[1])
    if (!g) return bad('not_found', 404)
    const mem = qp.members.all(g.id)
    if (mem.some((x) => isBlocked(x.device, device))) return bad('not_found', 404)
    if (method === 'GET') return ok({ id: g.id, name: g.name, members: mem.map((x) => ({ name: x.name, hue: x.hue, pid: pseudo(x.device), photo: avatarVersion(x.device) })).slice(0, 8), count: mem.length, member: !!qp.member.get(g.id, device) })
    if (write && m[2]) {
      const u = qp.getUser.get(device)
      if (!u) return bad('perfil', 403)
      if (qp.member.get(g.id, device)) return ok({ ok: true, id: g.id, already: true })
      if (mem.length >= 60) return bad('cheia', 409)
      const p = parse(u.data) ?? {}
      qp.addMember.run(g.id, device, p.name ?? 'Alguém', p.hue ?? 200, now, now)
      qp.touchGroup.run(now, g.id)
      groupNote(g.id, `${p.name ?? 'Alguém'} entrou na turma pelo link`)
      notify({ to: mem.filter((x) => groupAdmin(g, x.device)).map((x) => x.device), from: device, key: `gj-${g.id}`, title: `${p.name ?? 'Alguém'} entrou na turma${g.name ? ` ${g.name}` : ''}`, body: 'Pelo link de convite', url: 'turmas' })
      return ok({ ok: true, id: g.id })
    }
  }
  // admin: torna admin, tira de admin ou remove alguém (o dono não pode ser mexido)
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/members$/)) && write) {
    const g = qp.getGroup.get(m[1])
    if (!g || !groupAdmin(g, device)) return bad('not_admin', 403)
    const other = deviceOfPseudo(str(body.pid, 20))
    if (!other || !qp.member.get(m[1], other)) return bad('not_found', 404)
    if (other === g.owner_device) return bad('dono', 403)
    const who = db.prepare('SELECT name FROM group_members WHERE group_id = ? AND device = ?').get(m[1], other)?.name ?? 'Alguém'
    if (body.action === 'admin' || body.action === 'membro') {
      db.prepare('UPDATE group_members SET role = ? WHERE group_id = ? AND device = ?').run(body.action === 'admin' ? 'admin' : null, m[1], other)
      if (body.action === 'admin') notify({ to: [other], from: device, key: `ga-${m[1]}`, title: `Você agora é admin da turma${g.name ? ` ${g.name}` : ''}`, body: 'Dá pra chamar, remover e promover gente', url: 'turmas' })
      return ok({ ok: true })
    }
    if (body.action === 'remove') {
      if (other === device) return bad('self')
      qp.leave.run(m[1], other)
      groupNote(m[1], `${userName(device) ?? 'Um admin'} tirou ${who} da turma`)
      return ok({ ok: true })
    }
    return bad('action')
  }
  // chat da turma (contínuo, além dos recados de cada rolê)
  if ((m = path.match(/^\/api\/groups\/(t-[a-z0-9]{10})\/chat$/))) {
    if (!qp.member.get(m[1], device)) return bad('not_member', 403)
    if (method === 'GET') {
      const since = int(new URL(req.url, 'http://x').searchParams.get('since'), 0)
      return ok(db.prepare(`SELECT id, device, name, text, at, ref FROM group_messages WHERE group_id = ? AND at > ? AND id NOT IN (SELECT target_id FROM hidden WHERE kind = 'chat') ORDER BY at DESC LIMIT 60`).all(m[1], since)
        .reverse().map((x) => ({ id: x.id, name: x.name, text: x.text, at: x.at, mine: x.device === device, pid: x.device === 'system' ? null : pseudo(x.device), system: x.device === 'system', ref: x.ref ?? null })))
    }
    if (write) {
      const text = str(body.text, 500).trim()
      if (!text) return bad('text')
      if (db.prepare('SELECT COUNT(*) n FROM group_messages WHERE group_id = ? AND device = ? AND at > ?').get(m[1], device, now - 60_000).n >= 15) return bad('rate_limited', 429)
      const id = `gm-${randomBytes(6).toString('hex')}`
      const name = userName(device) ?? str(body.name, 40) ?? 'Alguém'
      // lugar compartilhado: guarda o id (e o resumo, se for lugar do Google) pra virar cartão com "pôr na votação"
      const pid = str(body.placeId, 120)
      const ref = pid && /^[A-Za-z0-9_-]{4,120}$/.test(pid) ? `place:${JSON.stringify(snap(body.place) ?? [pid])}` : null
      db.prepare('INSERT INTO group_messages (id, group_id, device, name, text, at, ref) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, m[1], device, name, text, now, ref)
      qp.touchGroup.run(now, m[1])
      const to = qp.members.all(m[1]).map((x) => x.device).filter((d) => d !== device && !isBlocked(d, device))
      notify({ to, key: `chat-${m[1]}`, title: `${name} na turma`, body: text.slice(0, 120), url: 'turmas' })
      return ok({ ok: true, id })
    }
  }

  /* ---------- página da casa (B2B) ---------- */
  const PID = /^[A-Za-z0-9_-]{4,120}$/
  // destaques e ofertas ativos (o app usa pra rotular "patrocinado" e mostrar a oferta pra grupos)
  if (method === 'GET' && path === '/api/venues/active') {
    const rows = db.prepare("SELECT place_id, data, sponsored_until FROM venues WHERE status = 'verificada'").all()
    return ok(rows.map((v) => { const d = parse(v.data) ?? {}; return { placeId: v.place_id, offer: d.offer || null, sponsored: (v.sponsored_until ?? 0) > now } })
      .filter((v) => v.offer || v.sponsored))
  }
  if ((m = path.match(/^\/api\/venues\/([A-Za-z0-9_-]{4,120})$/)) && method === 'GET') {
    const v = db.prepare('SELECT * FROM venues WHERE place_id = ?').get(m[1])
    if (!v) return ok({ status: 'livre' })
    const d = parse(v.data) ?? {}
    return ok({ status: v.status, mine: v.owner_device === device, bio: d.bio ?? '', instagram: d.instagram ?? '', groupMax: d.groupMax ?? null, offer: d.offer ?? '', sponsored: (v.sponsored_until ?? 0) > now })
  }
  // dono reivindica: vai pra fila do admin, que confirma ligando no telefone que o Google mostra
  if ((m = path.match(/^\/api\/venues\/([A-Za-z0-9_-]{4,120})\/claim$/)) && write) {
    const cur = db.prepare('SELECT status FROM venues WHERE place_id = ?').get(m[1])
    if (cur?.status === 'verificada') return bad('ja_verificada', 409)
    const claim = { name: str(body.name, 60), role: str(body.role, 40), contact: str(body.contact, 80), placeName: str(body.placeName, 80) }
    if (!claim.name || !claim.contact) return bad('claim')
    db.prepare(`INSERT INTO venues (place_id, owner_device, status, claim, at, updated_at) VALUES (?, ?, 'pendente', ?, ?, ?)
      ON CONFLICT(place_id) DO UPDATE SET owner_device = excluded.owner_device, status = 'pendente', claim = excluded.claim, updated_at = excluded.updated_at`).run(m[1], device, JSON.stringify(claim), now, now)
    notify({ to: adminDevices(), key: 'claim', title: 'Nova casa reivindicada', body: `${claim.placeName || m[1]} · ${claim.name}`, url: 'testes' })
    return ok({ ok: true })
  }
  // dono verificado edita a página e a oferta pra grupos
  if ((m = path.match(/^\/api\/venues\/([A-Za-z0-9_-]{4,120})$/)) && write) {
    const v = db.prepare('SELECT * FROM venues WHERE place_id = ?').get(m[1])
    if (!v || v.status !== 'verificada' || (v.owner_device !== device && !isAdmin(req))) return bad('not_owner', 403)
    const text = [body.bio, body.offer].map((x) => str(x, 300)).join(' ')
    if (/https?:\/\/|www\./i.test(text)) return bad('link')
    const d = { bio: str(body.bio, 300), instagram: str(body.instagram, 40).replace(/[^A-Za-z0-9._]/g, ''), groupMax: body.groupMax ? int(body.groupMax, 0) : null, offer: str(body.offer, 140) }
    db.prepare('UPDATE venues SET data = ?, updated_at = ? WHERE place_id = ?').run(JSON.stringify(d), now, m[1])
    return ok({ ok: true })
  }
  // relatório da casa (dono ou admin): últimos 30 dias
  if ((m = path.match(/^\/api\/venues\/([A-Za-z0-9_-]{4,120})\/report$/)) && method === 'GET') {
    const v = db.prepare('SELECT owner_device, status FROM venues WHERE place_id = ?').get(m[1])
    if (!isAdmin(req) && !(v && v.status === 'verificada' && v.owner_device === device)) return bad('not_owner', 403)
    const since = now - 30 * 86_400_000
    const like = `%"${m[1]}"%`
    return ok({
      views: db.prepare("SELECT COUNT(*) n FROM events WHERE name = 'screen' AND path = ? AND at >= ?").get(`/lugar/${m[1]}`, since).n,
      inRequests: db.prepare('SELECT COUNT(*) n FROM requests WHERE created_at >= ? AND data LIKE ?').get(since, like).n,
      votes: db.prepare("SELECT COUNT(*) n FROM votes WHERE kind = 'place' AND value = ? AND at >= ?").get(m[1], since).n,
      wins: db.prepare('SELECT COUNT(*) n FROM requests WHERE decided_place = ? AND decided_at >= ?').get(m[1], since).n,
      contacts: db.prepare("SELECT COUNT(*) n FROM events WHERE name = 'contact_casa' AND props LIKE ? AND at >= ?").get(like, since).n,
    })
  }
  if (method === 'GET' && path === '/api/venues/mine/list') {
    return ok(db.prepare("SELECT place_id, status, claim FROM venues WHERE owner_device = ?").all(device).map((v) => ({ placeId: v.place_id, status: v.status, name: parse(v.claim)?.placeName ?? v.place_id })))
  }
  if (method === 'GET' && path === '/api/admin/claims') {
    if (!isAdmin(req)) return bad('admin', 401)
    return ok(db.prepare("SELECT place_id, status, claim, sponsored_until, updated_at FROM venues ORDER BY status = 'pendente' DESC, updated_at DESC LIMIT 100").all()
      .map((v) => ({ placeId: v.place_id, status: v.status, claim: parse(v.claim), sponsoredUntil: v.sponsored_until ?? null, at: v.updated_at })))
  }
  if ((m = path.match(/^\/api\/admin\/claims\/([A-Za-z0-9_-]{4,120})$/)) && write) {
    if (!isAdmin(req)) return bad('admin', 401)
    const v = db.prepare('SELECT owner_device FROM venues WHERE place_id = ?').get(m[1])
    if (!v) return bad('not_found', 404)
    if (body.action === 'sponsor') {
      const days = Math.min(90, Math.max(0, int(body.days, 0)))
      db.prepare('UPDATE venues SET sponsored_until = ?, updated_at = ? WHERE place_id = ?').run(days ? now + days * 86_400_000 : null, now, m[1])
      return ok({ ok: true })
    }
    const status = body.action === 'approve' ? 'verificada' : 'recusada'
    db.prepare('UPDATE venues SET status = ?, updated_at = ? WHERE place_id = ?').run(status, now, m[1])
    if (v.owner_device) notify({ to: [v.owner_device], key: `claim-${m[1]}`, title: status === 'verificada' ? 'Sua casa foi verificada no rolê' : 'Não deu pra verificar sua casa', body: status === 'verificada' ? 'Já dá pra editar a página e criar oferta pra grupos' : 'Fale com a gente pra tentar de novo', url: `lugar/${m[1]}` })
    return ok({ ok: true })
  }

  // denúncia: o peso depende da confiança de quem denuncia (curadoria/nível alto pesa mais); soma 3 → some na hora e vai
  // pra fila da curadoria, que remove ou mantém. Texto denunciado passa pela IA na primeira denúncia: se for ofensa,
  // assédio, spam ou dado pessoal, some já (sem esperar mais ninguém). Regras públicas em /regras.
  if (method === 'POST' && path === '/api/reports') {
    if (!RE.device.test(device)) return bad('device')
    const kind = ['review', 'message', 'suggestion', 'photo', 'placephoto', 'chat', 'video'].includes(body.kind) ? body.kind : null
    const target = str(body.id, 60)
    if (!kind || !target) return bad('report')
    if (db.prepare('SELECT COUNT(*) n FROM reports WHERE device = ? AND at > ?').get(device, now - 3_600_000).n >= 20) return bad('rate_limited', 429)
    const reason = ['ofensivo', 'spam', 'falso', 'outro'].includes(body.reason) ? body.reason : 'outro'
    const first = !db.prepare("SELECT 1 FROM reports WHERE kind = ? AND target_id = ? LIMIT 1").get(kind, target)
    db.prepare('INSERT OR IGNORE INTO reports (id, kind, target_id, device, reason, at) VALUES (?, ?, ?, ?, ?, ?)').run(`rp-${randomBytes(6).toString('hex')}`, kind, target, device, reason, now)
    const weight = (d) => { const r = roleOf(d); if (r !== 'usuario') return 3; const lv = curatorOf(d).level.n; return lv >= 3 ? 3 : lv >= 2 ? 2 : 1 }
    const total = db.prepare("SELECT device FROM reports WHERE kind = ? AND target_id = ? AND status = 'aberta'").all(kind, target).reduce((a, r) => a + weight(r.device), 0)
    if (total >= 3) hideTarget(kind, target, 'denúncias')
    const text = first && hooks.moderateText ? reportedText(kind, target) : null
    if (text) track(Promise.resolve(hooks.moderateText(kind, text)).then((v) => { if (v && !v.ok) hideTarget(kind, target, `ia: ${v.motivo}`) }).catch(() => {}))
    return ok({ ok: true, hidden: total >= 3 })
  }
  if (method === 'GET' && path === '/api/admin/reports') {
    if (!isCurator(req)) return bad('admin', 401)
    const rows = db.prepare(`SELECT kind, target_id, COUNT(*) n, GROUP_CONCAT(reason) reasons, MAX(at) last FROM reports WHERE status = 'aberta' GROUP BY kind, target_id ORDER BY n DESC, last DESC LIMIT 50`).all()
    return ok(rows.map((r) => {
      const t = r.kind === 'review' ? db.prepare('SELECT name who, note text FROM reviews WHERE id = ?').get(r.target_id)
        : r.kind === 'message' ? db.prepare('SELECT voter who, text FROM messages WHERE id = ?').get(r.target_id)
        : r.kind === 'chat' ? db.prepare('SELECT name who, text FROM group_messages WHERE id = ?').get(r.target_id)
        : r.kind === 'placephoto' ? db.prepare("SELECT source who, 'p/' || place_id || '/' || id || '.jpg' text FROM place_photos WHERE id = ?").get(r.target_id)
        : r.kind === 'photo' ? db.prepare("SELECT voter who, request_id || '/' || id || '.jpg' text FROM photos WHERE id = ?").get(r.target_id)
        : r.kind === 'video' ? db.prepare("SELECT 'vídeo do TikTok' who, url text FROM place_videos WHERE id = ?").get(r.target_id)
        : db.prepare('SELECT by_name who, comment text FROM suggestions WHERE id = ?').get(r.target_id)
      return { kind: r.kind, id: r.target_id, count: r.n, reasons: [...new Set(String(r.reasons).split(','))], at: r.last, who: t?.who ?? '—', text: t?.text ?? '(já removido)' }
    }))
  }
  if ((m = path.match(/^\/api\/admin\/reports\/(review|message|suggestion|photo|placephoto|chat|video)\/([A-Za-z0-9_-]{1,60})$/)) && write) {
    if (!isCurator(req)) return bad('admin', 401)
    const [, kind, id] = m
    if (body.action === 'remove') {
      if (kind === 'review') db.prepare("UPDATE reviews SET status = 'removida', motivo = 'curadoria' WHERE id = ?").run(id)
      if (kind === 'message') db.prepare('DELETE FROM messages WHERE id = ?').run(id)
      if (kind === 'suggestion') db.prepare('DELETE FROM suggestions WHERE id = ?').run(id)
      if (kind === 'photo') removePhoto(id)
      if (kind === 'placephoto') removePlacePhoto(id)
      if (kind === 'chat') db.prepare('DELETE FROM group_messages WHERE id = ?').run(id)
      if (kind === 'video') db.prepare('DELETE FROM place_videos WHERE id = ?').run(id)
    } else {
      if (kind === 'review') db.prepare("UPDATE reviews SET status = 'ok', motivo = NULL WHERE id = ? AND status = 'oculta'").run(id)
      db.prepare('DELETE FROM hidden WHERE kind = ? AND target_id = ?').run(kind, id)
    }
    db.prepare("UPDATE reports SET status = ? WHERE kind = ? AND target_id = ?").run(body.action === 'remove' ? 'removida' : 'mantida', kind, id)
    return ok({ ok: true })
  }
  if (method === 'GET' && path === '/api/admin/check') {
    const role = keyOk(req) ? 'admin' : roleOf(devOf(req))
    // papel comum responde 200 (o app pergunta em toda abertura do perfil; 401 virava erro no console)
    return ok({ ok: role !== 'usuario', role })
  }
  if (method === 'GET' && path === '/api/admin/users') {
    if (!isAdmin(req)) return bad('admin', 401)
    return ok(db.prepare('SELECT device, data, hood, email, role, google_sub, consent_at, created_at FROM users ORDER BY created_at DESC LIMIT 300').all()
      .map((u) => ({ device: u.device, name: parse(u.data)?.name ?? '', hood: u.hood, email: u.email ?? null, google: !!u.google_sub, role: roleOf(u.device), createdAt: u.created_at })))
  }
  if ((m = path.match(/^\/api\/admin\/users\/([a-z0-9-]{8,40})\/role$/)) && write) {
    if (!isAdmin(req)) return bad('admin', 401)
    const role = ['usuario', 'curador'].includes(body.role) ? body.role : null // admin só pela lista de e-mails
    if (!role) return bad('role')
    const u = db.prepare('SELECT google_sub FROM users WHERE device = ?').get(m[1])
    if (!u?.google_sub) return bad('sem_google') // papel só pra quem entrou com Google
    db.prepare('UPDATE users SET role = ? WHERE device = ?').run(role, m[1])
    return ok({ ok: true })
  }

  /* ---- métricas, feedback, leads ---- */
  if (write && path === '/api/track') {
    const list = Array.isArray(body.events) ? body.events.slice(0, 60) : []
    // testes automáticos (E2E, auditoria) não entram nas métricas: o navegador avisa (navigator.webdriver), o UA é de
    // navegador headless ou a conta é de teste. O E2E emula um Pixel 7, então só o UA não basta.
    if (isAutomated(req, body, device)) return ok({ ok: true, n: 0, test: true })
    for (const e of list) {
      if (!RE.evName.test(String(e?.name)) || typeof e.id !== 'string') continue
      // hora do aparelho só vale se for plausível (fila offline de até 7 dias); senão usa a do servidor
      const at = int(e.at, now)
      q.insEv.run(str(e.id, 40), device, e.name, str(e.props?.src, 40) || null, str(e.path, 80), json(e.props, 1500) ?? '{}', at > now - 7 * DAY && at < now + 600_000 ? at : now)
    }
    return ok({ ok: true, n: list.length })
  }
  if (write && path === '/api/feedback') {
    const data = json({ text: str(body.text, 1000), score: int(body.score), path: str(body.path, 80) }, 1500)
    q.insFb.run(str(body.id, 40) || `f-${now}`, device, data, now)
    return ok({ ok: true })
  }
  if (write && path === '/api/leads') {
    const data = json({ placeId: str(body.placeId, 60), placeName: str(body.placeName, 60), requestId: str(body.requestId, 30) || undefined, day: str(body.day, 20), time: str(body.time, 20), people: int(body.people), name: str(body.name, 60), contact: str(body.contact, 40), note: str(body.note, 120) }, 1500)
    q.insLead.run(str(body.id, 40) || `l-${now}`, device, data, now)
    return ok({ ok: true })
  }
  if (method === 'GET' && path === '/api/stats') {
    if (!isAdmin(req)) return bad('admin', 401)
    return ok(stats())
  }
  if (method === 'GET' && path === '/api/painel') {
    if (!isAdmin(req)) return bad('admin', 401)
    return ok(painel(new URL(req.url, 'http://x').searchParams))
  }

  return bad('not_found', 404)
}

/* ---------- backlog N1–N17 (dez/2026): "não topo", disponibilidade, check-in, semana, voz do curador, âncoras,
   leads e cardápio da casa. Tudo aqui é chamado do começo do handleApi. ---------- */
const BLOCK_DAY = 86_400_000
/** semana ISO no fuso de SP ("2026-W49"): a "Rolês da semana" vira toda segunda */
function weekKey(t = Date.now()) {
  const d = new Date(t - 3 * 3600_000)
  const day = (d.getUTCDay() + 6) % 7
  const th = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3))
  const y = th.getUTCFullYear()
  const w = 1 + Math.floor((th - Date.UTC(y, 0, 1)) / (7 * BLOCK_DAY))
  return `${y}-W${String(w).padStart(2, '0')}`
}
/** pode escrever a "voz" do lugar e escolher os rolês da semana: curador/admin, ou curador da comunidade nível 3+ */
function canCurateVoice(req, device) { return isCurator(req) || (curatorOf(device).level?.n ?? 0) >= 3 }
const normHood = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const anchorOf = (dev) => db.prepare('SELECT area FROM anchors WHERE device = ?').get(dev)?.area ?? null
export const voiceHidden = (id) => !!db.prepare("SELECT 1 FROM hidden WHERE kind = 'voice' AND target_id = ?").get(id)

function handleBacklog(method, path, req, body, device, now) {
  const write = method === 'POST'
  let m

  /* N13: voto de aprovação: cada pessoa marca "não topo" (-1) ou "topo muito" (1) em quantas opções quiser; 0 limpa */
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/approve$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (!canVoteIn(r, device)) return bad('so_amigos', 403)
    if (r.decided_place) return bad('fechado', 409)
    const placeId = str(body.placeId, 60), val = int(body.val, 0)
    if (!RE.place.test(placeId) || ![-1, 0, 1].includes(val)) return bad('approve')
    if (!(parse(r.data)?.optionIds ?? []).includes(placeId)) return bad('not_option', 409)
    if (val === 0) db.prepare('DELETE FROM approvals WHERE request_id = ? AND device = ? AND place_id = ?').run(m[1], device, placeId)
    else db.prepare('INSERT OR REPLACE INTO approvals (request_id, device, place_id, val, voter, at) VALUES (?, ?, ?, ?, ?, ?)').run(m[1], device, placeId, val, str(body.voter, 40) || userName(device) || 'Alguém', now)
    joinGroupOf(m[1], device, str(body.voter, 40), body.hue)
    return ok({ ok: true })
  }
  /* N3: quando todo mundo pode: dias livres de cada pessoa (próximas 2 semanas) */
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/avail$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r) return bad('not_found', 404)
    if (!canVoteIn(r, device)) return bad('so_amigos', 403)
    const days = [...new Set((Array.isArray(body.days) ? body.days : []).map((d) => str(d, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].slice(0, 14)
    if (!days.length) db.prepare('DELETE FROM avail WHERE request_id = ? AND device = ?').run(m[1], device)
    else db.prepare('INSERT OR REPLACE INTO avail (request_id, device, days, voter, at) VALUES (?, ?, ?, ?, ?)').run(m[1], device, JSON.stringify(days), str(body.voter, 40) || userName(device) || 'Alguém', now)
    joinGroupOf(m[1], device, str(body.voter, 40), body.hue)
    return ok({ ok: true })
  }

  /* N5: check-in (o app só oferece quando o GPS está a até 200 m do lugar); 1 por lugar a cada 6 h */
  if (write && path === '/api/checkins') {
    if (!RE.device.test(device)) return bad('device')
    const placeId = str(body.placeId, 60)
    if (!RE.place.test(placeId)) return bad('place')
    const last = db.prepare('SELECT MAX(at) t FROM checkins WHERE place_id = ? AND device = ?').get(placeId, device)?.t ?? 0
    if (now - last < 6 * 3600_000) return ok({ ok: true, dup: true })
    if (db.prepare('SELECT COUNT(*) n FROM checkins WHERE device = ? AND at > ?').get(device, now - BLOCK_DAY).n >= 12) return bad('too_many', 429)
    db.prepare('INSERT INTO checkins (id, place_id, device, name, at) VALUES (?, ?, ?, ?, ?)').run(`ck-${randomBytes(6).toString('hex')}`, placeId, device, str(body.name, 80), now)
    return ok({ ok: true })
  }
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/checkins$/)) && method === 'GET') {
    const rows = db.prepare('SELECT device, MAX(at) at FROM checkins WHERE place_id = ? AND at > ? GROUP BY device').all(m[1], now - 180 * BLOCK_DAY)
    return ok({ n: rows.length, pids: rows.map((x) => pseudo(x.device)), mine: rows.find((x) => x.device === device)?.at ?? null })
  }
  if (method === 'GET' && path === '/api/checkins/mine') {
    return ok(db.prepare('SELECT place_id, name, at FROM checkins WHERE device = ? ORDER BY at DESC LIMIT 200').all(device).map((x) => ({ placeId: x.place_id, name: x.name ?? '', at: x.at })))
  }

  /* N1: Rolês da semana: curadores escolhem até 3 lugares por semana, com uma frase */
  if (method === 'GET' && path === '/api/weekly') {
    const cur = weekKey(now), prev = weekKey(now - 7 * BLOCK_DAY)
    let rows = db.prepare('SELECT week, place_id, device, note, place, at FROM weekly WHERE week = ? ORDER BY at').all(cur)
    let week = cur
    if (!rows.length) { rows = db.prepare('SELECT week, place_id, device, note, place, at FROM weekly WHERE week = ? ORDER BY at').all(prev); week = prev }
    return ok({ week, current: week === cur, items: rows.filter((x) => !voiceHidden(`wk-${x.week}-${x.place_id}`)).map((x) => ({ placeId: x.place_id, note: x.note, place: x.place ? parse(x.place) : undefined, at: x.at, by: { pid: pseudo(x.device), name: userName(x.device) ?? 'Curadoria', handle: handleOf(x.device), anchor: anchorOf(x.device) }, mine: x.device === device })) })
  }
  if (write && path === '/api/weekly') {
    if (!canCurateVoice(req, device)) return bad('curador', 403)
    const placeId = str(body.placeId, 60), note = str(body.note, 140).trim()
    const week = weekKey(now)
    if (body.remove === true && RE.place.test(placeId)) { db.prepare('DELETE FROM weekly WHERE week = ? AND place_id = ? AND (device = ? OR ? = 1)').run(week, placeId, device, isAdmin(req) ? 1 : 0); return ok({ ok: true }) }
    if (!RE.place.test(placeId) || note.length < 8) return bad('weekly')
    if (/https?:\/\/|www\./i.test(note)) return bad('link')
    if (db.prepare('SELECT COUNT(*) n FROM weekly WHERE week = ? AND device = ?').get(week, device).n >= 3 && !isAdmin(req)) return bad('limite', 429)
    if (db.prepare('SELECT COUNT(*) n FROM weekly WHERE week = ?').get(week).n >= 12) return bad('cheio', 409)
    const ps = placeId.startsWith('g-') ? snap(body.place) : null
    if (placeId.startsWith('g-') && (!ps || ps[0] !== placeId)) return bad('place_snapshot')
    db.prepare('INSERT OR REPLACE INTO weekly (week, place_id, device, note, place, at) VALUES (?, ?, ?, ?, ?, ?)').run(week, placeId, device, note, ps ? JSON.stringify(ps) : null, now)
    if (hooks.moderateText) track(Promise.resolve(hooks.moderateText('voice', note)).then((v) => { if (v && !v.ok) hideTarget('voice', `wk-${week}-${placeId}`, `ia: ${v.motivo}`) }).catch(() => {}))
    return ok({ ok: true, week })
  }

  /* N16: motivo com voz: o "por que ir" escrito por curador, com nome (um por curador por lugar) */
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/voice$/)) && write) {
    if (!canCurateVoice(req, device)) return bad('curador', 403)
    const text = str(body.text, 280).trim().replace(/\s+/g, ' ')
    if (body.remove === true || !text) { db.prepare('DELETE FROM voices WHERE place_id = ? AND device = ?').run(m[1], device); return ok({ ok: true }) }
    if (text.length < 20) return bad('curto')
    if (/https?:\/\/|www\./i.test(text)) return bad('link')
    db.prepare('INSERT OR REPLACE INTO voices (place_id, device, text, at) VALUES (?, ?, ?, ?)').run(m[1], device, text, now)
    db.prepare("DELETE FROM hidden WHERE kind = 'voice' AND target_id = ?").run(`${m[1]}|${pseudo(device)}`)
    if (hooks.moderateText) track(Promise.resolve(hooks.moderateText('voice', text)).then((v) => { if (v && !v.ok) hideTarget('voice', `${m[1]}|${pseudo(device)}`, `ia: ${v.motivo}`) }).catch(() => {}))
    return ok({ ok: true })
  }
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/voices$/)) && method === 'GET') {
    return ok(db.prepare('SELECT device, text, at FROM voices WHERE place_id = ? ORDER BY at DESC LIMIT 10').all(m[1])
      .filter((x) => !voiceHidden(`${m[1]}|${pseudo(x.device)}`))
      .map((x) => ({ pid: pseudo(x.device), name: userName(x.device) ?? 'Curadoria', handle: handleOf(x.device), anchor: anchorOf(x.device), level: curatorOf(x.device).level?.name ?? null, text: x.text, at: x.at, mine: x.device === device })))
  }
  // várias de uma vez (cards da votação e da lista): a mais recente por lugar
  if (method === 'GET' && path === '/api/voices') {
    const ids = (new URL(req.url, 'http://x').searchParams.get('ids') ?? '').split(',').filter((x) => RE.place.test(x)).slice(0, 40)
    const out = {}
    for (const id of ids) {
      const x = db.prepare('SELECT device, text FROM voices WHERE place_id = ? ORDER BY at DESC LIMIT 3').all(id).find((v) => !voiceHidden(`${id}|${pseudo(v.device)}`))
      if (x) out[id] = { name: userName(x.device) ?? 'Curadoria', text: x.text }
    }
    return ok(out)
  }

  /* N17: curador-âncora: o admin marca quem é referência de um bairro/cena (aparece no selo e na Home) */
  if (write && path === '/api/admin/anchors') {
    if (!isAdmin(req)) return bad('admin', 401)
    const dev = str(body.device, 40), area = str(body.area, 40).trim()
    if (!RE.device.test(dev) || !qp.getUser.get(dev)) return bad('device')
    if (!area) db.prepare('DELETE FROM anchors WHERE device = ?').run(dev)
    else db.prepare('INSERT OR REPLACE INTO anchors (device, area, at) VALUES (?, ?, ?)').run(dev, area, now)
    return ok({ ok: true })
  }
  if (method === 'GET' && path === '/api/anchors') {
    return ok(db.prepare('SELECT device, area FROM anchors ORDER BY at').all().map((x) => ({ pid: pseudo(x.device), name: userName(x.device) ?? 'Curador', handle: handleOf(x.device), photo: avatarVersion(x.device), area: x.area, curator: curatorChip(x.device) })))
  }
  if (method === 'GET' && path === '/api/admin/anchors') {
    if (!isAdmin(req)) return bad('admin', 401)
    return ok(Object.fromEntries(db.prepare('SELECT device, area FROM anchors').all().map((x) => [x.device, x.area])))
  }

  /* N8: mural da casa: pedidos abertos (link público) no bairro da casa nos últimos 7 dias, sem texto nem nomes */
  if ((m = path.match(/^\/api\/venues\/([A-Za-z0-9_-]{4,120})\/leads$/)) && method === 'GET') {
    const v = db.prepare('SELECT owner_device, status FROM venues WHERE place_id = ?').get(m[1])
    if (!isAdmin(req) && !(v && v.status === 'verificada' && v.owner_device === device)) return bad('not_owner', 403)
    const hood = normHood(new URL(req.url, 'http://x').searchParams.get('hood') ?? '')
    const placeId = m[1]
    const rows = db.prepare("SELECT id, data, created_at FROM requests WHERE created_at > ? AND decided_place IS NULL AND voters = 'link' ORDER BY created_at DESC LIMIT 300").all(now - 7 * BLOCK_DAY)
    const offered = new Set(db.prepare('SELECT request_id FROM venue_offers WHERE place_id = ?').all(placeId).map((x) => x.request_id))
    const out = []
    for (const r of rows) {
      const d = parse(r.data)
      const c = d?.criteria ?? {}
      if (d?.noOffers) continue
      if (!hood || normHood(c.hood) !== hood) continue
      out.push({ id: r.id, at: r.created_at, occasion: c.occasion ?? null, groupSize: c.groupSize ?? null, budget: c.budget ?? null, niches: c.niches ?? [], vibes: c.vibes ?? [], when: c.when ?? null, times: d.times ?? [], options: (d.optionIds ?? []).length, inVote: (d.optionIds ?? []).includes(placeId), offered: offered.has(r.id) })
      if (out.length >= 30) break
    }
    return ok(out)
  }
  if ((m = path.match(/^\/api\/venues\/([A-Za-z0-9_-]{4,120})\/offer$/)) && write) {
    const v = db.prepare('SELECT owner_device, status, data FROM venues WHERE place_id = ?').get(m[1])
    if (!(v && v.status === 'verificada' && v.owner_device === device) && !isAdmin(req)) return bad('not_owner', 403)
    const rid = str(body.requestId, 30), text = str(body.text, 120).trim()
    if (!RE.request.test(rid) || text.length < 5) return bad('offer')
    if (/https?:\/\/|www\./i.test(text)) return bad('link')
    const r = q.getReq.get(rid)
    if (!r || r.decided_place || (r.voters ?? 'link') !== 'link') return bad('not_found', 404)
    const data = parse(r.data)
    if (data.noOffers) return bad('sem_ofertas', 409)
    if (db.prepare('SELECT 1 FROM venue_offers WHERE place_id = ? AND request_id = ?').get(m[1], rid)) return bad('ja_ofertou', 409)
    if (db.prepare('SELECT COUNT(*) n FROM venue_offers WHERE request_id = ?').get(rid).n >= 2) return bad('limite_votacao', 429)
    if (db.prepare('SELECT COUNT(*) n FROM venue_offers WHERE place_id = ? AND at > ?').get(m[1], now - BLOCK_DAY).n >= 10) return bad('limite_dia', 429)
    const placeId = m[1]
    const ext = placeId.startsWith('g-')
    const ps = ext ? snap(body.place) : null
    if (ext && (!ps || ps[0] !== placeId)) return bad('place_snapshot')
    const room = data.optionIds.includes(placeId) ? [] : makeRoom(data, rid, 1)
    if (room === null) return bad('cheia', 409)
    const by = str(body.name, 40).trim() || 'A casa'
    q.sug.run(`vo-${randomBytes(5).toString('hex')}`, rid, placeId, by, `Oferta da casa: ${text}`, 30, device, now, ps ? JSON.stringify(ps) : null)
    if (ps) data.places = [...(data.places ?? []).filter((p) => p[0] !== placeId), ps].slice(-12)
    if (!data.optionIds.includes(placeId)) data.optionIds = [...data.optionIds, placeId]
    data.removed = (data.removed ?? []).filter((x) => x !== placeId)
    db.prepare('UPDATE requests SET data = ? WHERE id = ?').run(JSON.stringify(data), rid)
    db.prepare('INSERT INTO venue_offers (id, place_id, request_id, text, at) VALUES (?, ?, ?, ?, ?)').run(`vf-${randomBytes(5).toString('hex')}`, placeId, rid, text, now)
    notify({ to: [r.author_device], key: `vo-${rid}`, title: `${by} mandou uma oferta`, body: text.slice(0, 80), url: `r/${rid}` })
    return ok({ ok: true })
  }
  // a autora pode recusar ofertas de casas na votação dela
  if ((m = path.match(/^\/api\/requests\/(r-[a-z0-9-]{1,24})\/offers$/)) && write) {
    const r = q.getReq.get(m[1])
    if (!r || r.author_device !== device) return bad('not_author', 403)
    const data = parse(r.data)
    data.noOffers = body.off === true
    db.prepare('UPDATE requests SET data = ? WHERE id = ?').run(JSON.stringify(data), m[1])
    return ok({ ok: true })
  }

  /* N14: cardápio da casa: foto → IA de visão extrai os itens → busca por prato ("tem omakase") */
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/menu$/)) && method === 'GET') {
    const x = db.prepare('SELECT items, at, status FROM menus WHERE place_id = ?').get(m[1])
    return ok(x ? { items: x.status === 'ok' ? parse(x.items) ?? [] : [], at: x.at, status: x.status } : { items: [], at: null, status: 'nenhum' })
  }
  if ((m = path.match(/^\/api\/places\/([A-Za-z0-9_-]{4,120})\/menu$/)) && write) {
    const v = db.prepare('SELECT owner_device, status FROM venues WHERE place_id = ?').get(m[1])
    if (!(v && v.status === 'verificada' && v.owner_device === device) && !isCurator(req)) return bad('not_owner', 403)
    if (!hooks.readMenu) return bad('sem_ia', 503)
    const buf = Buffer.from(String(body.data ?? '').replace(/^data:image\/jpeg;base64,/, ''), 'base64')
    if (buf.length < 2000 || buf.length > 2_400_000 || buf[0] !== 0xff || buf[1] !== 0xd8) return bad('photo')
    const append = body.append === true
    const prev = append ? parse(db.prepare('SELECT items FROM menus WHERE place_id = ?').get(m[1])?.items ?? '[]') ?? [] : []
    db.prepare("INSERT OR REPLACE INTO menus (place_id, items, status, device, at) VALUES (?, ?, 'lendo', ?, ?)").run(m[1], JSON.stringify(prev), device, now)
    track(Promise.resolve(hooks.readMenu(`data:image/jpeg;base64,${buf.toString('base64')}`)).then((res) => {
      const items = (Array.isArray(res?.itens) ? res.itens : []).slice(0, 120).map((it) => ({ n: str(it?.nome, 60).trim(), p: Number.isFinite(Number(it?.preco)) && Number(it.preco) > 0 ? Math.round(Number(it.preco) * 100) / 100 : undefined, c: str(it?.categoria, 30).trim() || undefined })).filter((it) => it.n.length >= 2)
      const all = [...prev, ...items].filter((it, i, a) => a.findIndex((y) => y.n.toLowerCase() === it.n.toLowerCase()) === i).slice(0, 200)
      db.prepare('UPDATE menus SET items = ?, status = ?, at = ? WHERE place_id = ?').run(JSON.stringify(all), all.length ? 'ok' : 'ilegivel', Date.now(), m[1])
    }).catch(() => db.prepare("UPDATE menus SET status = 'erro' WHERE place_id = ?").run(m[1])))
    return ok({ ok: true, status: 'lendo' })
  }
  if (method === 'GET' && path === '/api/menus/index') {
    return ok(Object.fromEntries(db.prepare("SELECT place_id, items FROM menus WHERE status = 'ok'").all()
      .map((x) => [x.place_id, (parse(x.items) ?? []).map((it) => it.n).join(' | ').toLowerCase().slice(0, 4000)])))
  }
  return null
}

/** textos aprovados sobre um lugar (avaliações, comentário de quem indicou, notas da curadoria) para o resumo da IA */
export function placeTexts(id) {
  const reviews = db.prepare(`SELECT verdict, note, aspects, extra FROM reviews WHERE place_id = ? AND status = 'ok' ORDER BY at DESC LIMIT 30`).all(id)
    .map((r) => { const e = parse(r.extra ?? 'null') ?? {}; return { veredito: r.verdict, texto: r.note || undefined, notas: parse(r.aspects ?? 'null') ?? undefined, voltaria: e.again, com: e.with } })
  const pl = db.prepare(`SELECT comment FROM places WHERE id = ? AND status = 'ok'`).get(id)
  const curadoria = db.prepare('SELECT note FROM curation_log WHERE place_id = ? AND note IS NOT NULL AND note != \'\' ORDER BY at DESC LIMIT 5').all(id).map((r) => r.note)
  return { reviews, indicacao: pl?.comment || undefined, curadoria }
}
