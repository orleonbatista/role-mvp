import { createReadStream } from 'node:fs'
// Gateway do rolê para testes: fica entre o túnel (cloudflared) e o PC.
//  - LLM: expõe SÓ /extract e /ask (nunca a API crua do Ollama), com origem permitida, limite e fila de 1 na GPU.
//  - Dados: /api/* (api.mjs, SQLite) com pedidos, votos, sugestões, curadoria e métricas compartilhados entre aparelhos.
//   node apps/api/server.mjs        (ou apps\api\start.cmd, que também abre o túnel)
import http from 'node:http'
import { moderationRules } from '../../packages/shared/src/llmPrompt.ts'
import { deviceForLogin, isAdminReq, resolveSession, checkDeadlines, ogPage, photoFile, placePhotoFile, avatarFile, dropPushSub, hooks, pushSubsOf, adminKeyFile, similarExamples, googleLogin, insertReview, placeTexts, dataDir, handleApi, insertPlace, placeForModeration, purgeGoogleSnaps, validLatLng, gphotoGet, gphotoPut, gphotoFile, gphotoName, purgeGphotos, painelDaily } from './api.mjs'
import { cepAddress } from './geo.mjs'
import { createAi } from './ai.mjs'
import { DEFAULT_ORIGINS, makeAllowedOrigin, sameOrigin, send, who } from './http-util.mjs'
import { createPush } from './push.mjs'
import { track } from './pending.mjs'

const PORT = Number(process.env.PORT ?? 8787)
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? DEFAULT_ORIGINS)
  .split(',').map((s) => s.trim())
// ID do cliente do login com Google (público por natureza; o token só vale pra este app)
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? '235507423712-egg04ho66g7e4o8v552nrb4dck494opm.apps.googleusercontent.com'

const ai = createAi({ dataDir, similarExamples, placeTexts })
const { llm, moderateLLM, MODEL } = ai
hooks.moderateText = ai.moderateText
const push = createPush(dataDir)
// avisos: no máximo 1 por pedido e tipo a cada 2 min por aparelho (votos em sequência viram 1 aviso)
const lastPush = new Map()
// nota de foto de lugar pela IA de visão (Gemini): o que vale mostrar no carrossel
const PHOTO_SYSTEM = `Você avalia fotos enviadas para a ficha de um bar/restaurante/balada no app rolê.
Dê "nota" de 0 a 10 para o quanto a foto ajuda alguém a decidir ir: ambiente, fachada, mesas, balcão, drinks e pratos bem fotografados valem mais;
nitidez e luz contam. "serve"=false se for cardápio/print/meme/documento, se não for de um lugar, se tiver conteúdo impróprio,
ou se o foco for o rosto de pessoas identificáveis. "motivo": até 8 palavras em português.`
const PHOTO_SCHEMA = { type: 'object', properties: { nota: { type: 'number' }, serve: { type: 'boolean' }, motivo: { type: 'string' } }, required: ['nota', 'serve', 'motivo'] }
hooks.scorePhoto = (dataUrl) => llm.vision(PHOTO_SYSTEM, dataUrl, PHOTO_SCHEMA, 25_000)
// cardápio da casa (N14): foto do cardápio → itens (nome, preço, categoria) pra busca por prato
const MENU_SYSTEM = `Você lê a foto de um cardápio de bar/restaurante no app rolê e lista os itens que dá pra ler.
Para cada item: "nome" como está escrito (sem descrição longa), "preco" em reais (número, sem "R$"; 0 se não houver),
"categoria" curta (ex.: drinks, cervejas, entradas, pratos, sushi, sobremesas). Ignore textos que não são itens (endereço, wi-fi, avisos).
Se a foto não for um cardápio, devolva itens vazio.`
const MENU_SCHEMA = { type: 'object', properties: { itens: { type: 'array', items: { type: 'object', properties: { nome: { type: 'string' }, preco: { type: 'number' }, categoria: { type: 'string' } }, required: ['nome'] } } }, required: ['itens'] }
hooks.readMenu = (dataUrl) => llm.vision(MENU_SYSTEM, dataUrl, MENU_SCHEMA, 45_000, { maxTokens: 4000, ask: 'Liste os itens deste cardápio.' })
hooks.notify = (e) => {
  const now = Date.now()
  for (const s of pushSubsOf(e.to)) {
    const k = `${e.key}|${s.device}`
    if (!e.key.startsWith('d-') && now - (lastPush.get(k) ?? 0) < 120_000) continue
    lastPush.set(k, now)
    void track(push.send(s, { title: e.title, body: e.body, url: e.url, tag: e.key }).then((st) => {
      console.log(`[${new Date().toLocaleTimeString('pt-BR')}] push ${e.key} → ${st}`)
      if (st === 'gone') dropPushSub(s.endpoint)
    }))
  }
}

const allowedOrigin = makeAllowedOrigin(ORIGINS)

// limites por aparelho (sessão/X-Device) e, bem mais folgado, por IP: no Brasil a operadora põe muita gente atrás do
// mesmo IP (CGNAT) e a turma toda costuma estar no mesmo Wi-Fi; limitar só por IP barrava gente de verdade

// limite separado pra API de dados (bem mais folgado que o do LLM)
const apiHits = new Map()
function apiLimitedKey(key, max) {
  const now = Date.now()
  const arr = (apiHits.get(key) ?? []).filter((t) => now - t < 60_000)
  if (arr.length >= max) return true
  arr.push(now)
  apiHits.set(key, arr)
  return false
}
function apiLimited(req, ip, write) {
  const w = write ? 'w' : 'r', k = who(req, ip)
  if (apiLimitedKey(`ip:${ip}:${w}`, write ? 540 : 2400)) return true
  return k !== `ip:${ip}` && apiLimitedKey(`${k}:${w}`, write ? 90 : 400)
}



const server = http.createServer(async (req, res) => {
  const origin = allowedOrigin(req.headers.origin)
  if (req.method === 'OPTIONS') {
    res.writeHead(origin ? 204 : 403, origin ? {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type, X-Device, X-Admin-Key, X-Session', 'Access-Control-Max-Age': '600', Vary: 'Origin',
    } : {})
    return res.end()
  }
  const path = (req.url ?? '').split('?')[0]
  // fotos do rolê: públicas mas com endereço impossível de adivinhar; <img> não manda Origin, por isso fora de /api/
  let mm
  if (req.method === 'GET' && (mm = path.match(/^\/media\/(r-[a-z0-9-]{1,24})\/(ph-[a-f0-9]{12}\.jpg)$/))) {
    const f = photoFile(mm[1], mm[2])
    if (!f) { res.writeHead(404); return res.end() }
    // CORS liberado: o app baixa a foto pra salvar no celular (álbum e "escolher fotos")
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' })
    return createReadStream(f).pipe(res)
  }
  if (req.method === 'GET' && (mm = path.match(/^\/media\/a\/(u-[a-f0-9]{16})\.jpg$/))) {
    const f = avatarFile(mm[1])
    if (!f) return send(res, 404, { error: 'not_found' }, origin)
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' })
    return createReadStream(f).pipe(res)
  }
  if (req.method === 'GET' && (mm = path.match(/^\/media\/p\/([A-Za-z0-9_-]{4,120})\/(pp-[a-f0-9]{12}\.jpg)$/))) {
    const f = placePhotoFile(mm[1], mm[2])
    if (!f) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' })
    return createReadStream(f).pipe(res)
  }
  if (req.method === 'GET' && (mm = path.match(/^\/media\/g\/([a-f0-9]{32})\.jpg$/))) {
    const f = gphotoFile(mm[1])
    if (!f) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=2592000', 'X-Content-Type-Options': 'nosniff' })
    return createReadStream(f).pipe(res)
  }
  // convite de agenda (.ics) pro Calendário do iPhone, Outlook etc.: só formata o que veio no link (nada é lido nem guardado)
  if (req.method === 'GET' && path === '/ics') {
    const q = new URL(req.url, 'http://x').searchParams
    const stamp = /^\d{8}T\d{6}Z$/
    const s0 = q.get('s') ?? '', e0 = q.get('e') ?? ''
    if (!stamp.test(s0) || !stamp.test(e0)) return send(res, 400, { error: 'bad_date' }, null)
    const esc = (v, n) => String(v ?? '').slice(0, n).replace(/\\/g, '\\\\').replace(/[;,]/g, (c) => '\\' + c).replace(/\r?\n/g, '\\n')
    const link = /^https:\/\/(orleonbatista\.github\.io\/role-mvp|[a-z0-9]+\.cloudfront\.net)\/[\w\-./?=&%#]*$/.test(q.get('u') ?? '') ? q.get('u') : ''
    const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//role//pt-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
      `UID:${s0}-${Math.random().toString(36).slice(2)}@role`, `DTSTAMP:${now}`, `DTSTART:${s0}`, `DTEND:${e0}`,
      `SUMMARY:${esc(q.get('t') || 'Rolê', 120)}`, `LOCATION:${esc(q.get('l'), 200)}`, `DESCRIPTION:${esc(q.get('d'), 500)}${link ? '\\n' + esc(link, 300) : ''}`,
      ...(link ? [`URL:${link}`] : []),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Rolê daqui a pouco', 'TRIGGER:-PT2H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="role.ics"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    return res.end(ics)
  }
  // prévia dinâmica do link de votação (título com as opções); pessoas seguem pro app. Ligar quando houver domínio fixo
  if (req.method === 'GET' && (mm = path.match(/^\/og\/r\/(r-[a-z0-9-]{1,24})$/))) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' })
    return res.end(ogPage(mm[1], new URL(req.url, 'http://x').search))
  }
  if (path.startsWith('/api/')) {
    if (!origin && !sameOrigin(req)) return send(res, 403, { error: 'origin' }, null)
    const ip = String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? '?')
    const write = req.method === 'POST'
    if (apiLimited(req, ip, write)) return send(res, 429, { error: 'rate_limited' }, origin)
    const sessErr = resolveSession(req, path)
    if (sessErr) return send(res, 401, sessErr, origin)
    // teste de avisos (admin): manda um aviso pros aparelhos do próprio admin e devolve o resultado de cada envio
    if (req.method === 'POST' && path === '/api/admin/push-test') {
      if (!isAdminReq(req)) return send(res, 401, { error: 'admin' }, origin)
      const subs = pushSubsOf([String(req.headers['x-device'] ?? '')])
      const results = await Promise.all(subs.map((s) => push.send(s, { title: 'Teste de aviso do rolê', body: 'Se você está vendo isto, os avisos funcionam.', url: 'testes', tag: 'teste' }).catch((e) => `erro: ${e.message}`)))
      return send(res, 200, { subs: subs.length, results }, origin)
    }
    let body = {}
    if (write) {
      let raw = ''
      const limit = /\/photos?$/.test(path) ? 2_400_000 : 16_000 // foto (base64, já reduzida no celular) cabe; o resto é pequeno
      for await (const chunk of req) { raw += chunk; if (raw.length > limit) return send(res, 413, { error: 'too_large' }, origin) }
      try { body = JSON.parse(raw || '{}') } catch { return send(res, 400, { error: 'bad_json' }, origin) }
    }
    if (req.method === 'GET' && path === '/api/push/key') return send(res, 200, { key: push.publicKey }, origin)
    // foto do Google já guardada? (GET) / guarda a que este aparelho acabou de pegar no Google (POST com o endereço
    // temporário da foto: o servidor baixa de googleusercontent.com, sem chave)
    if (path === '/api/gphoto') {
      const n = req.method === 'GET' ? new URL(req.url, 'http://x').searchParams.get('n') : body?.name
      if (!gphotoName(n)) { console.warn(`gphoto: nome recusado (${String(n ?? '').length} caracteres)`); return send(res, 400, { error: 'name' }, origin) }
      if (req.method === 'GET') { const url = gphotoGet(n); return url ? send(res, 200, { url }, origin) : send(res, 404, { error: 'miss' }, origin) }
      if (write) {
        const have = gphotoGet(n)
        if (have) return send(res, 200, { url: have }, origin)
        let u
        try { u = new URL(String(body?.uri ?? '')) } catch { return send(res, 400, { error: 'uri' }, origin) }
        if (u.protocol !== 'https:' || !/(^|\.)googleusercontent\.com$/.test(u.hostname)) { console.warn(`gphoto: endereço recusado (${u.hostname})`); return send(res, 400, { error: 'uri' }, origin) }
        try {
          const r = await fetch(u, { signal: AbortSignal.timeout(8000), redirect: 'follow' })
          const type = r.headers.get('content-type') ?? ''
          const buf = Buffer.from(await r.arrayBuffer())
          if (!r.ok || !/^image\//.test(type) || buf.length < 1000 || buf.length > 3_000_000) { console.warn(`gphoto: imagem recusada (${r.status} ${type} ${buf.length} bytes)`); return send(res, 422, { error: 'image' }, origin) }
          return send(res, 200, { url: gphotoPut(n, buf) }, origin)
        } catch (e) { console.warn('gphoto:', e.message); return send(res, 422, { error: 'fetch' }, origin) }
      }
    }
    // CEP → endereço (Correios via BrasilAPI/ViaCEP); a coordenada o app pega no Google
    let gm
    if (req.method === 'GET' && (gm = path.match(/^\/api\/geo\/cep\/(\d{8})$/))) {
      try { const g = await cepAddress(gm[1]); return g ? send(res, 200, g, origin) : send(res, 404, { error: 'cep' }, origin) }
      catch (e) { console.warn('cep:', e.message); return send(res, 404, { error: 'geo' }, origin) }
    }
    // login com Google: valida o ID token no Google (assinatura, validade, público = nosso app, e-mail verificado)
    if (write && path === '/api/auth/google') {
      const cred = String(body.credential ?? '')
      if (cred.length < 100 || cred.length > 4096) return send(res, 400, { error: 'credential' }, origin)
      try {
        const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(cred)}`, { signal: AbortSignal.timeout(8000) })
        const t = r.ok ? await r.json() : null
        const valid = t && t.aud === GOOGLE_CLIENT_ID && ['accounts.google.com', 'https://accounts.google.com'].includes(t.iss) &&
          Number(t.exp) * 1000 > Date.now() && (t.email_verified === 'true' || t.email_verified === true) && t.sub
        if (!valid) return send(res, 401, { error: 'google_token' }, origin)
        const [status, out] = googleLogin(String(t.sub), String(t.email ?? '').slice(0, 120), String(t.given_name ?? t.name ?? ''), deviceForLogin(req))
        console.log(`[${new Date().toLocaleTimeString('pt-BR')}] login google ${status} ${out.existing ? 'conta existente' : 'conta nova'}`)
        return send(res, status, out, origin)
      } catch (e) {
        console.warn('google:', e.message)
        return send(res, 502, { error: 'google' }, origin)
      }
    }
    // avaliação "Quem foi": comentário passa pelas mesmas regras + LLM do catálogo antes de ficar público
    if (write && path === '/api/reviews') {
      const note = String(body.note ?? '').slice(0, 400)
      let verdict = { ok: true, motivo: '' }
      const rule = note.trim() ? moderationRules(String(body.placeName ?? 'lugar'), note) : null
      if (rule) verdict = { ok: false, motivo: rule }
      else if (note.trim()) verdict = await moderateLLM(String(body.placeName ?? 'lugar'), note)
      const [status, out] = insertReview(body, String(req.headers['x-device'] ?? ''), verdict)
      console.log(`[${new Date().toLocaleTimeString('pt-BR')}] avaliação ${status} ${out.status ?? ''} ${verdict.motivo ? '(' + verdict.motivo + ')' : ''}`)
      return send(res, status, out, origin)
    }
    // catálogo comunitário: regras + LLM decidem se o lugar entra direto ou vai pra revisão da curadoria
    if (write && path === '/api/places') {
      const m = placeForModeration(body)
      if (!m) return send(res, 400, { error: 'place' }, origin)
      let verdict = { ok: true, motivo: '' }
      if (!m.exists) {
        const rule = moderationRules(m.name, m.comment)
        if (rule) verdict = { ok: false, motivo: rule }
        else if (m.comment.trim()) verdict = await moderateLLM(m.name, m.comment)
      }
      const [status, out] = insertPlace(body, String(req.headers['x-device'] ?? ''), verdict)
      console.log(`[${new Date().toLocaleTimeString('pt-BR')}] lugar ${status} ${out.status ?? ''} "${m.name}" ${verdict.motivo ? '(' + verdict.motivo + ')' : ''}`)
      return send(res, status, out, origin)
    }
    try {
      const [status, out] = handleApi(req.method, path, req, body)
      if (write) console.log(`[${new Date().toLocaleTimeString('pt-BR')}] api ${status} ${req.method} ${path}`)
      return send(res, status, out, origin)
    } catch (e) {
      console.warn('falha api:', e.message)
      return send(res, 500, { error: 'server' }, origin)
    }
  }
  // IA (/health, /extract, /ask, /pick, /summary): ai.mjs. Na AWS essas rotas vão pra Lambda de IA, fora da VPC
  return ai.handle(req, res, origin)
})

// termos do Google: só o place_id pode ficar guardado. Nome/bairro de lugares do Google que entraram em pedidos
// (opções da votação) saem depois de 30 dias, a não ser que a comunidade tenha confirmado o lugar (catálogo).
// Na Lambda não há processo vivo: as rotinas rodam pela ação "tick" (agendada no EventBridge).
if (!process.env.AWS_LAMBDA_FUNCTION_NAME) (await import('./db.mjs')).releaseMigrationLock()
// painel (ADR 41): agrega os dias fechados e apaga eventos com mais de 180 dias; erro aqui não para o resto do tick
const painelStep = () => { try { painelDaily() } catch (e) { console.error('painel', e?.message ?? e) } }
export function tick() { purgeGoogleSnaps(); checkDeadlines(); purgeGphotos(); painelStep() }
const onLambda = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)
if (!onLambda) {
  purgeGoogleSnaps()
  setInterval(purgeGoogleSnaps, 12 * 3600_000).unref()
  setInterval(checkDeadlines, 5 * 60_000).unref()
  setInterval(painelStep, 60 * 60_000).unref()
}

export const listening = new Promise((resolve) => server.listen(PORT, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`gateway do rolê em http://127.0.0.1:${PORT}  (modelo ${MODEL}, origens: ${ORIGINS.join(', ')})`)
  console.log(`dados: ${process.env.ROLE_DB === 'pg' ? 'Postgres' : 'SQLite'} em ${process.env.ROLE_DB === 'pg' ? process.env.DB_HOST : dataDir} · chave da curadoria em ${adminKeyFile}`)
  resolve(PORT)
}))
