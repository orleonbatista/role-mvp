// Lambda da API: o mesmo backend do PC (server.mjs + api.mjs), com Postgres (RDS, login IAM) e fotos no S3.
// Na partida a frio:
//   1. lê do SSM o estado (chave da curadoria, sal dos apelidos, VAPID, admins) e as chaves de IA -> /tmp/data e env
//   2. sobe o server.mjs em 127.0.0.1 e repassa cada evento da Function URL pra ele (zero mudança nas rotas)
// Ações por Invoke direto: migrate (cria o usuário IAM do banco), import (traz os dados do PC), tick (rotinas), ping.
import { mkdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { GetParametersByPathCommand, SSMClient } from '@aws-sdk/client-ssm'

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

async function ssmPath(path) {
  // SSM tem endpoint IPv6 (dual-stack): a VPC não tem NAT nem endpoint de interface
  const ssm = new SSMClient({ useDualstackEndpoint: true })
  const out = {}
  let NextToken
  do {
    const r = await ssm.send(new GetParametersByPathCommand({ Path: path, WithDecryption: true, NextToken }))
    for (const p of r.Parameters ?? []) out[p.Name.slice(path.length)] = p.Value
    NextToken = r.NextToken
  } while (NextToken)
  return out
}

let boot
const ensureBoot = () => (boot ??= bootstrap().catch((e) => { boot = null; throw e }))
async function bootstrap() {
  mkdirSync(DATA, { recursive: true })
  // ROLE_SSM=off: teste local do pacote (sem AWS)
  const [state, secrets] = process.env.ROLE_SSM === 'off' ? [{}, {}] : await Promise.all([ssmPath(`/role/${ENV}/state/`), ssmPath(`/role/${ENV}/secrets/`)])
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

const BIN = /^(image\/|application\/octet-stream|font\/)/
function forward(event) {
  const h = { ...event.headers }
  // IP real de quem chamou (limites por IP no server.mjs): CloudFront manda CloudFront-Viewer-Address "ip:porta"
  const viewer = h['cloudfront-viewer-address']
  h['cf-connecting-ip'] = viewer ? viewer.replace(/:\d+$/, '').replace(/^\[|\]$/g, '') : (h['x-forwarded-for'] ?? '').split(',')[0].trim()
  if (event.cookies?.length) h.cookie = event.cookies.join('; ')
  delete h['x-origin-verify']
  const body = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : null
  if (body) h['content-length'] = String(body.length)
  // /gw/* no CloudFront vira /* aqui (a função de borda já tira o prefixo; isto cobre chamada direta)
  const path = (event.rawPath ?? '/').replace(/^\/gw(?=\/)/, '')
  const url = path + (event.rawQueryString ? `?${event.rawQueryString}` : '')
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method: event.requestContext?.http?.method ?? 'GET', path: url, headers: h }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        const type = String(res.headers['content-type'] ?? '')
        const headers = {}
        for (const [k, v] of Object.entries(res.headers)) if (k !== 'set-cookie' && k !== 'connection' && k !== 'transfer-encoding') headers[k] = Array.isArray(v) ? v.join(', ') : String(v)
        const bin = BIN.test(type)
        resolve({ statusCode: res.statusCode, headers, cookies: res.headers['set-cookie'], isBase64Encoded: bin, body: buf.toString(bin ? 'base64' : 'utf8') })
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

export async function handler(event, context) {
  if (event?.action) return action(event)
  const headers = event?.headers ?? {}
  if (headers['x-origin-verify'] !== process.env.ORIGIN_VERIFY) return { statusCode: 403, body: '{"error":"forbidden"}' }
  await ensureBoot()
  const out = await forward(event)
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
    default: return { ok: false, error: 'acao_desconhecida' }
  }
}
