// Lambda de IA: /health, /extract, /ask, /pick, /summary (ai.mjs), fora da VPC e com limite de concorrência
// próprio (semáforo no DynamoDB, semaphore.mjs). Uma fila de IA lenta não tira vaga da API de dados. O que o prompt precisa do banco (exemplos parecidos,
// textos da comunidade sobre o lugar) vem da Lambda da API por Invoke: de fora pra dentro, nunca o contrário.
import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'
import { accessLog, forward, siteOrigins, ssmPath } from '../lambda-api/adapter.mjs'
import { makeAllowedOrigin } from '../http-util.mjs'
import { createSemaphore } from './semaphore.mjs'

const ENV = process.env.ENV ?? 'test'
const DATA = '/tmp/data'
const PORT = 8788
const SECRET_ENV = { gemini_api_key: 'GEMINI_API_KEY', groq_api_key: 'GROQ_API_KEY', openrouter_api_key: 'OPENROUTER_API_KEY' }
const lambda = new LambdaClient({})
const semaphore = createSemaphore({ table: process.env.TABLE, max: Number(process.env.AI_MAX_INFLIGHT ?? 3) })

async function fromApi(payload, fallback) {
  try {
    const r = await lambda.send(new InvokeCommand({ FunctionName: process.env.API_FUNCTION, Payload: Buffer.from(JSON.stringify(payload)) }))
    if (r.FunctionError) throw new Error(Buffer.from(r.Payload).toString().slice(0, 200))
    return JSON.parse(Buffer.from(r.Payload).toString()) ?? fallback
  } catch (e) {
    // sem o banco a IA ainda responde (só perde os exemplos/textos da comunidade)
    console.warn(JSON.stringify({ msg: 'aiContext falhou', kind: payload.kind, err: e.message }))
    return fallback
  }
}

let boot
async function bootstrap() {
  mkdirSync(DATA, { recursive: true })
  const [secrets, config] = process.env.ROLE_SSM === 'off' ? [{}, {}] : await Promise.all([ssmPath(`/role/${ENV}/secrets/`), ssmPath(`/role/${ENV}/config/`)])
  for (const [k, env] of Object.entries(SECRET_ENV)) if (secrets[k] && secrets[k] !== 'PREENCHER') process.env[env] ??= secrets[k]
  siteOrigins(config)
  const { createAi } = await import('../ai.mjs')
  const ai = createAi({
    dataDir: DATA,
    similarExamples: (text) => fromApi({ action: 'aiContext', kind: 'examples', text }, []),
    placeTexts: (id) => fromApi({ action: 'aiContext', kind: 'place', id }, { reviews: [], curadoria: [] }),
  })
  const allowedOrigin = makeAllowedOrigin(process.env.ALLOWED_ORIGINS.split(','))
  const server = http.createServer(async (req, res) => {
    const origin = allowedOrigin(req.headers.origin)
    if (req.method === 'OPTIONS') {
      res.writeHead(origin ? 204 : 403, origin ? {
        'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Content-Type, X-Device, X-Admin-Key, X-Session', 'Access-Control-Max-Age': '600', Vary: 'Origin',
      } : {})
      return res.end()
    }
    try { await ai.handle(req, res, origin) } catch (e) {
      console.error(JSON.stringify({ msg: 'falha ia', err: e.message }))
      if (!res.headersSent) { res.writeHead(500); res.end('{"error":"server"}') }
    }
  })
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r))
}

let cold = true // primeira requisição deste contêiner (o REPORT da plataforma fica de fora com system_log_level WARN)
export async function handler(event) {
  if (event?.action === 'ping') return { ok: true, from: 'ai', env: ENV }
  if ((event?.headers ?? {})['x-origin-verify'] !== process.env.ORIGIN_VERIFY) return { statusCode: 403, body: '{"error":"forbidden"}' }
  const t0 = Date.now()
  const first = cold
  cold = false
  let out
  try {
    out = await serve(event)
    return out
  } finally {
    accessLog('ai', event, out?.statusCode ?? 500, t0, first)
  }
}

async function serve(event) {
  boot ??= bootstrap().catch((e) => { boot = null; throw e })
  await boot
  // Só as chamadas de IA (POST) disputam vaga no semáforo; /health e o preflight passam direto.
  if ((event?.requestContext?.http?.method ?? 'GET') !== 'POST') return forward(event, PORT)
  const owner = event?.requestContext?.requestId ?? `${Date.now()}-${Math.random()}`
  const held = await semaphore.acquire(owner)
  if (!held) {
    console.log(JSON.stringify({ msg: 'ia ocupada', max: process.env.AI_MAX_INFLIGHT }))
    return { statusCode: 429, headers: { 'content-type': 'application/json', 'retry-after': '3', 'cache-control': 'no-store' }, body: '{"error":"ai_busy"}' }
  }
  try {
    return await forward(event, PORT)
  } finally {
    await semaphore.release(held, owner)
  }
}
