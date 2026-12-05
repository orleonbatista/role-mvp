// IA do rolê: /health, /extract, /ask, /pick e /summary (e a moderação/visão usadas pela API).
// No PC roda dentro do server.mjs; na AWS, numa Lambda fora da VPC (lambda-ai), separada da API: uma chamada de IA
// de 20 s não ocupa a vaga de quem está votando. Dados do banco chegam por funções injetadas (no PC, direto do
// api.mjs; na AWS, por Invoke da Lambda da API).
import { screen } from '../../packages/shared/src/guard.ts'
import { DESTAQUES, askBody, linkPlaceBody, moderateBody, moderateTextBody, ollamaBody, pickBody, summaryBody } from '../../packages/shared/src/llmPrompt.ts'
import { createLLM } from './providers.mjs'
import { sameOrigin, send, who } from './http-util.mjs'

export function createAi({ dataDir, similarExamples, placeTexts }) {
  const OLLAMA = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
  const MODEL = process.env.LLM_MODEL ?? 'qwen2.5:7b'
  const MAX_TEXT = 400
  const PER_MIN = 20
  const PER_DAY = 400
  const llm = createLLM({ dataDir, ollamaModel: MODEL })
  const summaryCache = new Map() // resumo dos lugares: só memória (o que veio do Google não vai pro disco)
  const str2 = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
  const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 12).map((x) => x.slice(0, 40)) : [])
  const hits = new Map() // chave -> timestamps (ms)
  const strikes = new Map()
  const stats = { ok: 0, fail: 0, limited: 0, since: new Date().toISOString() }
  function limitedKey(key, perMin, perDay) {
    const now = Date.now()
    const list = (hits.get(key) ?? []).filter((t) => now - t < 86_400_000)
    const lastMin = list.filter((t) => now - t < 60_000).length
    if (lastMin >= perMin || list.length >= perDay) return true
    list.push(now)
    hits.set(key, list)
    return false
  }
  const limited = (req, ip) => limitedKey(`ip:${ip}`, PER_MIN * 6, PER_DAY * 6) || (who(req, ip) !== `ip:${ip}` && limitedKey(who(req, ip), PER_MIN, PER_DAY))

  /** moderação pela LLM (8 s); se falhar, deixa passar — as regras já pegaram o óbvio */
  async function moderateLLM(name, comment) {
    try {
      const j = JSON.parse((await llm.chat(moderateBody(MODEL, name, comment), 8000)).content || '{}')
      return { ok: j.ok !== false, motivo: j.ok === false ? String(j.motivo ?? 'conteúdo suspeito').slice(0, 60) : '' }
    } catch { return { ok: true, motivo: '' } }
  }

  /** texto denunciado: a IA decide se some já (até a curadoria revisar). Falhou → null (fica só no peso das denúncias) */
  async function moderateText(kind, text) {
    try {
      const j = JSON.parse((await llm.chat(moderateTextBody(MODEL, kind, text), 8000)).content || '{}')
      return { ok: j.ok !== false, motivo: j.ok === false ? String(j.motivo ?? 'conteúdo impróprio').slice(0, 60) : '' }
    } catch { return null }
  }

  /** link do TikTok → { videoId, nome, bairro, cidade }: legenda pelo oEmbed público e a IA acha o lugar citado.
   *  A legenda não é da pessoa (é do vídeo): não passa pelo filtro de injeção, só vai como dado com limite de tamanho. */
  async function linkPlace(body, res, origin) {
    let url = String(body.url ?? '').trim().slice(0, 300)
    try {
      let u = new URL(url)
      // link curto (vm./vt.tiktok.com): segue o redirecionamento até o vídeo
      if (/^(vm|vt)\.tiktok\.com$/.test(u.hostname)) { const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(6000) }); u = new URL(r.url) }
      if (!/^(www\.|m\.)?tiktok\.com$/.test(u.hostname)) return send(res, 400, { error: 'link' }, origin)
      const id = u.pathname.match(/\/video\/(\d{8,25})/)?.[1]
      if (!id) return send(res, 400, { error: 'link' }, origin)
      url = `https://www.tiktok.com${u.pathname}`
      const oe = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(6000) })
      if (!oe.ok) return send(res, 404, { error: 'video' }, origin)
      const o = await oe.json()
      const caption = String(o.title ?? '').slice(0, 600), author = String(o.author_unique_id ?? o.author_name ?? '').slice(0, 40)
      let j = { nome: '', bairro: '', cidade: '' }
      if (caption.trim()) try { j = JSON.parse((await llm.chat(linkPlaceBody(MODEL, caption, author), 12_000)).content || '{}') } catch { /* sem IA: devolve só o vídeo */ }
      const clean = (v) => String(v ?? '').replace(/[#@]/g, '').trim().slice(0, 60)
      return send(res, 200, { videoId: id, url, author, nome: clean(j.nome), bairro: clean(j.bairro), cidade: clean(j.cidade) }, origin)
    } catch { return send(res, 400, { error: 'link' }, origin) }
  }

  async function handle(req, res, origin) {
    if (req.method === 'GET' && req.url === '/health') {
      // ok se houver ao menos um provedor de nuvem configurado ou a GPU local com o modelo
      const providers = llm.status()
      let gpu = false
      try {
        const r = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) })
        gpu = ((await r.json()).models ?? []).some((m) => m.name === MODEL || m.model === MODEL)
      } catch { /* PC sem Ollama */ }
      const cloud = providers.filter((p) => p.provider !== 'ollama' && p.configured && !p.coolingDown)
      const ok = gpu || cloud.length > 0
      const model = cloud[0] ? `${cloud[0].model} (${cloud[0].provider})` : MODEL
      return send(res, ok ? 200 : 503, { ok, model, gpu, providers, stats }, origin)
    }
    if (req.method !== 'POST' || (req.url !== '/extract' && req.url !== '/ask' && req.url !== '/pick' && req.url !== '/summary' && req.url !== '/linkplace')) return send(res, 404, { error: 'not_found' }, origin)
    if (!origin && !sameOrigin(req)) return send(res, 403, { error: 'origin' }, null)

    const ip = String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? '?')
    if (limited(req, ip)) { stats.limited++; return send(res, 429, { error: 'rate_limited' }, origin) }

    let raw = ''
    for await (const chunk of req) { raw += chunk; if (raw.length > 12_000) return send(res, 413, { error: 'too_large' }, origin) }
    let body
    try { body = JSON.parse(raw) } catch { return send(res, 400, { error: 'bad_json' }, origin) }

    // filtro antes da IA: tentativa de injeção ou assunto fora do rolê não chega no modelo (zero token gasto);
    // quem insiste (3 em 10 min) fica 15 min sem IA
    const key = who(req, ip)
    if ((strikes.get(key)?.until ?? 0) > Date.now()) { stats.limited++; return send(res, 429, { error: 'guard_cooldown' }, origin) }
    if (req.url === '/linkplace') return linkPlace(body, res, origin)
    const userText = req.url === '/ask' ? body.question : req.url === '/pick' ? body.pedido : body.text
    // /summary não tem texto livre da pessoa (só ids e dados do lugar): não passa pelo filtro
    const g = req.url === '/summary' ? { ok: true } : screen(userText, req.url === '/ask' ? 200 : MAX_TEXT)
    if (!g.ok) {
      if (g.reason === 'injecao' || g.reason === 'fora') {
        const st = strikes.get(key) ?? { at: [], until: 0 }
        st.at = [...st.at.filter((t) => Date.now() - t < 600_000), Date.now()]
        if (st.at.length >= 3) st.until = Date.now() + 15 * 60_000
        strikes.set(key, st)
        console.warn(`[guard] ${g.reason} ${key.slice(0, 14)} "${String(userText).slice(0, 60)}"`)
      }
      stats.guarded = (stats.guarded ?? 0) + 1
      return send(res, 422, { error: 'guard', reason: g.reason }, origin)
    }

    if (req.url === '/pick') {
      // curadoria da IA sobre os candidatos da busca: escolhe e justifica com os fatos recebidos
      const pedido = String(body.pedido ?? '').trim().slice(0, MAX_TEXT)
      const cands = Array.isArray(body.cands) ? body.cands.slice(0, 10) : []
      if (!pedido || cands.length < 2) return send(res, 400, { error: 'bad_pick' }, origin)
      const clean = cands.map((c, i) => ({
        i, nome: String(c?.nome ?? '').slice(0, 60), tipo: String(c?.tipo ?? '').slice(0, 40),
        ...Object.fromEntries(['distancia_km', 'nota_google', 'avaliacoes_google', 'nota_comunidade'].map((k) => [k, Number.isFinite(Number(c?.[k])) && c?.[k] !== null ? Number(c[k]) : null])),
        ...(Number.isFinite(Number(c?.preco_estimado)) && c?.preco_estimado != null ? { preco_estimado: Number(c.preco_estimado) } : {}),
        ...Object.fromEntries(['area_externa', 'cerveja', 'drinks', 'musica_ao_vivo', 'bom_pra_grupo', 'aberto_no_horario_pedido'].map((k) => [k, typeof c?.[k] === 'boolean' ? c[k] : null])),
        curado_pela_comunidade: c?.curado_pela_comunidade === true,
      }))
      const job = (async () => {
        const t0 = Date.now()
        const out = await llm.chat(pickBody(MODEL, pedido, clean), 20_000)
        const j = JSON.parse(out.content || '{}')
        const seen = new Set()
        const escolhas = (Array.isArray(j.escolhas) ? j.escolhas : [])
          .filter((e) => Number.isInteger(e?.i) && e.i >= 0 && e.i < clean.length && !seen.has(e.i) && seen.add(e.i))
          .slice(0, 5).map((e) => ({ i: e.i, destaques: (Array.isArray(e.destaques) ? e.destaques : []).filter((d) => DESTAQUES.includes(d)).slice(0, 2) }))
        return { escolhas, model: out.model, via: out.via, ms: Date.now() - t0 }
      })()
      try {
        const out = await job
        stats.ok++
        console.log(`[${new Date().toLocaleTimeString('pt-BR')}] pick ${out.via} ${out.ms}ms  ${ip}  ${out.escolhas.length}/${clean.length}  "${pedido.slice(0, 50)}"`)
        return send(res, 200, out, origin)
      } catch (e) {
        stats.fail++
        console.warn('falha pick:', e.message)
        return send(res, 502, { error: 'llm_failed' }, origin)
      }
    }

    if (req.url === '/summary') {
      // resumo do lugar: o que a comunidade escreveu (banco) + o que o app trouxe do Google na hora (não é guardado; cache só em memória)
      const placeId = String(body.placeId ?? '').slice(0, 200)
      if (!placeId) return send(res, 400, { error: 'bad_place' }, origin)
      const g = body.google && typeof body.google === 'object' ? body.google : {}
      const gReviews = Array.isArray(g.reviews) ? g.reviews.filter((t) => typeof t === 'string').slice(0, 5).map((t) => t.slice(0, 500)) : []
      const own = await placeTexts(placeId)
      const nOwn = own.reviews.length + own.curadoria.length + (own.indicacao ? 1 : 0)
      const key = `${placeId}|${nOwn}|${gReviews.length}|${g.editorial ? 1 : 0}`
      const hit = summaryCache.get(key)
      if (hit && Date.now() - hit.at < 6 * 3600_000) return send(res, 200, hit.out, origin)
      if (!nOwn && !gReviews.length && !g.editorial && !g.generative) return send(res, 200, { empty: true }, origin)
      const facts = {
        lugar: { nome: str2(body.name, 80), tipo: str2(body.kind, 30), bairro: str2(body.hood, 60), estilos: arr(body.niches), clima: arr(body.vibes), preco: body.price },
        comunidade: own,
        google: { descricao: str2(g.editorial, 300) || undefined, resumo: str2(g.generative, 600) || undefined, serve: arr(g.serves), avaliacoes: gReviews },
      }
      try {
        const t0 = Date.now()
        const r = await llm.chat(summaryBody(MODEL, facts), 30_000)
        const j = JSON.parse(r.content || '{}')
        const list = (a, n) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 40)).slice(0, n) : [])
        const out = {
          summary: { resumo: String(j.resumo ?? '').trim().slice(0, 320), comida: list(j.comida, 6), bebida: list(j.bebida, 6), elogios: list(j.elogios, 4), criticas: list(j.criticas, 3), bomPara: list(j.bom_para, 4) },
          sources: { comunidade: nOwn, google: gReviews.length }, model: r.model, via: r.via, ms: Date.now() - t0,
        }
        if (!out.summary.resumo) throw new Error('vazio')
        summaryCache.set(key, { at: Date.now(), out })
        if (summaryCache.size > 500) summaryCache.delete(summaryCache.keys().next().value)
        stats.ok++
        console.log(`[${new Date().toLocaleTimeString('pt-BR')}] summary ${out.ms}ms  ${ip}  ${placeId}`)
        return send(res, 200, out, origin)
      } catch (e) {
        stats.fail++
        console.warn('falha summary:', e.message)
        return send(res, 502, { error: 'llm_failed' }, origin)
      }
    }

    if (req.url === '/ask') {
      // pergunta sobre as opções de uma votação: só fatos de lugares (máx. 6), pergunta curta, resposta curta
      const question = String(body.question ?? '').trim()
      const pedido = String(body.pedido ?? '').trim().slice(0, MAX_TEXT)
      const facts = Array.isArray(body.facts) ? body.facts.slice(0, 6) : []
      if (!question || question.length > 200 || !facts.length) return send(res, 400, { error: 'bad_question' }, origin)
      const job = (async () => {
        const t0 = Date.now()
        const out = await llm.chat(askBody(MODEL, question, pedido, facts), 25_000)
        return { answer: out.content.trim().slice(0, 600), model: out.model, via: out.via, ms: Date.now() - t0 }
      })()
      try {
        const out = await job
        stats.ok++
        console.log(`[${new Date().toLocaleTimeString('pt-BR')}] ask ${out.ms}ms  ${ip}  "${question.slice(0, 60)}"`)
        return send(res, 200, out, origin)
      } catch (e) {
        stats.fail++
        console.warn('falha ask:', e.message)
        return send(res, 502, { error: 'llm_failed' }, origin)
      }
    }

    const text = String(body.text ?? '').trim()
    if (!text || text.length > MAX_TEXT) return send(res, 400, { error: 'bad_text' }, origin)

    // uma extração por vez: a GPU de 8 GB não ganha nada com paralelismo e o tempo fica previsível
    const job = (async () => {
      const t0 = Date.now()
      const out = await llm.chat(ollamaBody(MODEL, text, await similarExamples(text)), 20_000)
      return { raw: JSON.parse(out.content || '{}'), model: out.model, via: out.via, ms: Date.now() - t0 }
    })()
    try {
      const out = await job
      stats.ok++
      console.log(`[${new Date().toLocaleTimeString('pt-BR')}] ok ${out.via} ${out.ms}ms  ${ip}  "${text.slice(0, 60)}"`)
      send(res, 200, out, origin)
    } catch (e) {
      stats.fail++
      console.warn('falha:', e.message)
      send(res, 502, { error: 'llm_failed' }, origin)
    }
  }

  return { llm, moderateLLM, moderateText, handle, MODEL }
}
