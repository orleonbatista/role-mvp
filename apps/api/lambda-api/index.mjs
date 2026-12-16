// Lambda da API: o mesmo backend do PC (server.mjs + api.mjs), com Postgres (RDS, login IAM) e fotos no S3.
// Na partida a frio:
//   1. lê do SSM o estado (chave da curadoria, sal dos apelidos, VAPID, admins) e as chaves de IA -> /tmp/data e env
//   2. sobe o server.mjs em 127.0.0.1 e repassa cada evento da Function URL pra ele (zero mudança nas rotas)
// Ações por Invoke direto: migrate (cria o usuário IAM do banco), import (traz os dados do PC), tick (rotinas), ping.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { accessLog, forward, ssmPath, siteOrigins } from './adapter.mjs'

const ENV = process.env.ENV ?? 'test'
const DATA = '/tmp/data'
const PORT = 8787
process.env.ROLE_DATA_DIR = DATA
process.env.ROLE_DB = 'pg'
process.env.PORT = String(PORT)
process.env.HOST = '127.0.0.1'
if (process.env.MEDIA_BUCKET) process.env.ROLE_MEDIA_BUCKET ??= process.env.MEDIA_BUCKET

// arquivo do PC -> parâmetro em /role/<env>/state/
const STATE_FILES = { admin_key: 'admin-key.txt', pseudo_salt: 'pseudo-salt.txt', admins: 'admins.json', vapid: 'vapid.json' }
const SECRET_ENV = { gemini_api_key: 'GEMINI_API_KEY', groq_api_key: 'GROQ_API_KEY', openrouter_api_key: 'OPENROUTER_API_KEY', google_places_api_key: 'GOOGLE_PLACES_API_KEY' }


let boot
let cold = true // primeira requisição deste contêiner (o REPORT da plataforma fica de fora com system_log_level WARN)
const ensureBoot = () => (boot ??= bootstrap().catch((e) => { boot = null; throw e }))
async function bootstrap() {
  mkdirSync(DATA, { recursive: true })
  // ROLE_SSM=off: teste local do pacote (sem AWS)
  const [state, secrets, config] = process.env.ROLE_SSM === 'off' ? [{}, {}, {}] : await Promise.all([ssmPath(`/role/${ENV}/state/`), ssmPath(`/role/${ENV}/secrets/`), ssmPath(`/role/${ENV}/config/`)])
  siteOrigins(config)
  for (const [k, file] of Object.entries(STATE_FILES)) if (state[k]) writeFileSync(join(DATA, file), state[k])
  for (const [k, env] of Object.entries(SECRET_ENV)) if (secrets[k] && secrets[k] !== 'PREENCHER') process.env[env] ??= secrets[k]
  const missing = Object.keys(STATE_FILES).filter((k) => !state[k])
  // sem o estado do PC o api.mjs gera chaves novas em /tmp (somem a cada partida): avisa alto
  if (missing.length) console.warn(JSON.stringify({ msg: 'estado ausente no SSM; gerando efêmero', missing }))
  // confere o banco antes de carregar o api.mjs: um módulo ES que falha na carga fica com o erro em cache
  // e o contêiner nunca mais se recupera
  const { callSync } = await import('../bridge.mjs')
  callSync('get', ['SELECT 1 AS ok', []])
  try {
    const srv = await import('../server.mjs')
    ;(await import('../db.mjs')).releaseMigrationLock()
    await srv.listening
    return srv
  } catch (e) {
    console.error(JSON.stringify({ msg: 'falha ao carregar o backend; reciclando o contêiner', err: e.message }))
    setTimeout(() => process.exit(1), 50)
    throw e
  }
}

export async function handler(event, context) {
  if (event?.action) return action(event)
  const headers = event?.headers ?? {}
  if (headers['x-origin-verify'] !== process.env.ORIGIN_VERIFY) return { statusCode: 403, body: '{"error":"forbidden"}' }
  const t0 = Date.now()
  const first = cold
  cold = false
  let out
  try {
    await ensureBoot()
    out = await forward(event, PORT)
  } finally {
    accessLog('api', event, out?.statusCode ?? 500, t0, first)
  }
  // push e nota de foto continuam depois da resposta: segura o contêiner um pouco pra não congelar no meio
  const { drain } = await import('../pending.mjs')
  await drain(Math.min(8000, Math.max(0, (context?.getRemainingTimeInMillis?.() ?? 10_000) - 2000)))
  return out
}

async function action(ev) {
  switch (ev.action) {
    case 'ping': return { ok: true, from: 'api', env: ENV }
    case 'tick': { const srv = await ensureBoot(); srv.tick(); return { ok: true } }
    case 'migrate': return (await import('./admin.mjs')).migrate(ev)
    case 'import': { await ensureBoot(); return (await import('./admin.mjs')).importDump(ev) }
    case 'sql': return (await import('./admin.mjs')).sql(ev)
    // limpeza de dados de teste automático (contagem por padrão; apply: true apaga). Ver purgeTestData no api.mjs
    case 'purgeTests': { await ensureBoot(); return (await import('../api.mjs')).purgeTestData(ev) }
    // a Lambda de IA (fora da VPC) pede ao banco só o que o prompt precisa
    case 'aiContext': {
      await ensureBoot()
      const api = await import('../api.mjs')
      if (ev.kind === 'examples') return api.similarExamples(String(ev.text ?? '').slice(0, 400))
      if (ev.kind === 'place') return api.placeTexts(String(ev.id ?? '').slice(0, 200))
      return null
    }
    default: return { ok: false, error: 'acao_desconhecida' }
  }
}
