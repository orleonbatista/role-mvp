import { ReviewDetailsInput, detailsPayload, emptyDetails } from './ReviewDetails'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Camera, Check, MapPin, Search, Sparkles, X } from 'lucide-react'
import { Button, Chip, Cover, Page, TopBar, cx } from '../ui/primitives'
import { ease } from '../ui/motion'
import { placeIcon } from '../ui/placeIcon'
import { analyzePlace, confirmCommunityPlace, useCreateReview, useProfile, useSync } from '../lib/api'
import { addPlaceVideo, uploadPlacePhoto } from '../data/remote'
import { linkPlaceLLM, type LinkPlace } from '../data/llm'
import { TIKTOK_RE } from './PlaceVideos'
import { discoverForTaste } from '../lib/gdiscover'
import { kmBetween } from '../lib/hours'
import { shrink } from './GroupPanel'
import { useQueryClient } from '@tanstack/react-query'
import { NICHES, OCCASIONS, VIBES, nicheLabel, occasionLabel, priceLabel, vibeLabel } from '../lib/labels'
import { placesEnabled, searchGoogle, searchesLeftToday } from '../lib/places'
import { isCommunity, placeById, places } from '../data/seeds/places'
import { track } from '../lib/track'
import type { Niche, Occasion, Place, Vibe } from '../lib/types'

const PRICES = [{ v: 40, l: 'até R$ 50' }, { v: 75, l: 'R$ 50–100' }, { v: 130, l: 'R$ 100+' }]
const toggle = <T,>(a: T[], v: T, max: number) => (a.includes(v) ? a.filter((x) => x !== v) : a.length >= max ? [...a.slice(1), v] : [...a, v])
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Curadoria sem pedido: quem conhece um lugar indica, confirma estilo/vibe/ocasião (IA pré-marca) e ele
 *  entra no catálogo da comunidade. Usado pelos curadores fundadores e pelo "Conhece? Indicar" da base. */
export function IndicarPage() {
  const nav = useNavigate()
  const qs = new URLSearchParams(location.search)
  const presetId = qs.get('id')
  const fNiche = qs.get('n') as Niche | null
  const fHood = qs.get('h')
  const [q, setQ] = useState('')
  const [google, setGoogle] = useState<Place[] | null>(null)
  const [gMsg, setGMsg] = useState('')
  const [picked, setPicked] = useState<Place | null>(() => (presetId ? placeById.get(presetId) ?? null : null))
  const [comment, setComment] = useState('')
  const [conf, setConf] = useState<{ name: string; niches: Niche[]; vibes: Vibe[]; occasions: Occasion[]; price: number } | null>(null)
  const [ai, setAi] = useState({ engine: '', flag: null as string | null, busy: false })
  const [done, setDone] = useState<{ name: string; status: string; motivo?: string; photos?: string } | null>(null)
  const [count, setCount] = useState(0)
  const [shots, setShots] = useState<string[]>([]) // fotos escolhidas (já reduzidas), enviadas ao salvar
  const [sending, setSending] = useState(false)
  // quem cura foi lá: a curadoria já leva a avaliação junto (antes o lugar curado aparecia como "ninguém avaliou")
  const [verdict, setVerdict] = useState<'amei' | 'ok' | null>(null)
  const [det, setDet] = useState(emptyDetails)
  // link do TikTok colado na busca: a IA lê a legenda, acha o lugar e o vídeo vai junto pra ficha depois de curar
  const [video, setVideo] = useState<LinkPlace | null>(null)
  const [reading, setReading] = useState(false)
  const isLink = TIKTOK_RE.test(q.trim())
  const me = useProfile().data
  const [, setTick] = useState(0)
  const review = useCreateReview()
  const curator = !!useSync().data?.curator
  const maxShots = curator ? 10 : 3
  const qc = useQueryClient()
  useEffect(() => { track('indicar_opened', { preset: !!presetId, gap: fNiche && fHood ? `${fNiche}@${fHood}` : undefined }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // candidatos: com busca, tudo que bate no nome/bairro; sem busca e com lacuna (estilo+bairro), a base daquele recorte
  const results = useMemo(() => {
    const t = norm(q.trim())
    if (t.length >= 2) return places.filter((p) => p.kind !== 'evento' && (norm(p.name).includes(t) || norm(p.hood) === t)).slice(0, 15)
    if (fHood) return places.filter((p) => p.hood === fHood && p.curation === 'base' && (!fNiche || p.niches.includes(fNiche))).slice(0, 15)
    // sem busca: lugares reais perto de quem cura e ainda sem curadoria, no gosto dela (Google, mais perto primeiro)
    const home = me?.home
    if (home && !isLink) return places.filter((p) => p.curation === 'base' && p.kind !== 'evento' && (!me.niches?.length || p.niches.some((n) => me.niches.includes(n))))
      .map((p) => ({ p, d: kmBetween(home, p) ?? 99 })).filter((x) => x.d <= 4).sort((a, b) => a.d - b.d).slice(0, 8).map((x) => x.p)
    return []
  }, [q, fHood, fNiche, done, me?.home, isLink]) // eslint-disable-line react-hooks/exhaustive-deps
  // a base perto ainda não foi buscada nesta sessão: uma busca do gosto (Google, com teto mensal) e recalcula
  useEffect(() => {
    if (!me?.home || fHood || q || results.length) return
    void discoverForTaste({ lat: me.home.lat, lng: me.home.lng }, me.niches ?? []).then(() => setTick((n) => n + 1))
  }, [me?.home?.lat]) // eslint-disable-line react-hooks/exhaustive-deps

  async function readLink() {
    setReading(true); setGMsg('lendo o vídeo…')
    const r = await linkPlaceLLM(q.trim())
    setReading(false)
    track('tiktok_link_read', { ok: !!r, found: !!r?.nome })
    if (!r) { setGMsg('Não consegui ler esse link. Cole o link de um vídeo do TikTok.'); return }
    setVideo(r)
    if (!r.nome) { setQ(''); setGMsg('A legenda não cita o lugar. Busque pelo nome; o vídeo vai junto pra ficha.'); return }
    const term = [r.nome, r.bairro, r.cidade].filter(Boolean).join(' ')
    setQ(term); setGMsg('')
    await searchG(term)
  } // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!picked) { setConf(null); return }
    setConf({ name: picked.name, niches: picked.niches.slice(0, 3), vibes: picked.vibes.slice(0, 2), occasions: picked.occasions.slice(0, 2), price: PRICES.reduce((a, b) => (Math.abs(b.v - picked.price) < Math.abs(a.v - picked.price) ? b : a)).v })
    setComment(''); setAi({ engine: '', flag: null, busy: false }); setShots([]); setVerdict(null)
  }, [picked?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!picked || !comment.trim()) return
    const t = setTimeout(async () => {
      setAi((a) => ({ ...a, busy: true }))
      const r = await analyzePlace({ comment: comment.trim(), name: conf?.name ?? picked.name, niches: picked.niches, occasions: picked.occasions.slice(0, 2) }).catch(() => null)
      if (r) setConf((c) => c && { ...c, niches: r.niches.length ? r.niches : c.niches, vibes: r.vibes.length ? r.vibes : c.vibes, occasions: r.occasions.length ? r.occasions : c.occasions })
      setAi({ engine: r?.engine ?? '', flag: r?.flag ?? null, busy: false })
    }, 900)
    return () => clearTimeout(t)
  }, [comment, picked?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function searchG(term = q.trim()) {
    setGMsg('buscando…')
    const r = await searchGoogle(term)
    track('places_search', { ok: r.ok, from: 'indicar' })
    if (r.ok) { setGoogle(r.places); setGMsg(r.places.length ? '' : 'Nada encontrado em SP.') }
    else setGMsg(r.reason === 'limite_dia' ? 'A cota de buscas do Google de hoje acabou.' : r.reason === 'limite_aparelho' ? 'Você já usou as buscas no Google de hoje.' : 'Não consegui buscar agora.')
  }

  async function save() {
    if (!picked || !conf) return
    const final: Place = { ...picked, name: conf.name.trim() || picked.name, niches: conf.niches, vibes: conf.vibes, occasions: conf.occasions, price: conf.price, tagline: 'Sugerido pela comunidade', curation: undefined }
    setSending(true)
    const r = await confirmCommunityPlace(final, comment.trim()).catch(() => null)
    // avaliação de quem curou: vira a nota da comunidade do lugar (só se a curadoria foi aceita)
    if (verdict && r && r.status !== 'revisao') await review.mutateAsync({ placeId: final.id, went: true, verdict, note: comment.trim(), ...detailsPayload(det) }).catch(() => null)
    if (video && r) { const v = await addPlaceVideo(final.id, video.url).catch(() => null); track('tiktok_attached', { ok: !!v, from: 'indicar' }); setVideo(null) }
    let sent = 0
    for (const d of shots) { try { if ((await uploadPlacePhoto(final.id, d))?.ok) sent++ } catch { /* segue */ } }
    setSending(false)
    qc.invalidateQueries({ queryKey: ['curation-meta'] }) // data da curadoria vem do servidor
    if (sent) { qc.invalidateQueries({ queryKey: ['place-photos', final.id] }); qc.invalidateQueries({ queryKey: ['own-photos', final.id] }) }
    track('community_place', { status: r?.status, engine: ai.engine, from: 'indicar', photos: shots.length, sent })
    setDone({ name: final.name, status: r?.status ?? 'local', motivo: r?.motivo, photos: shots.length ? `${sent} de ${shots.length} foto(s) enviada(s); a IA avalia antes de aparecerem` : undefined })
    setCount((n) => n + 1)
    setPicked(null); setGoogle(null); setQ('')
  }

  const row = (p: Place) => {
    const curated = isCommunity(p) || !p.source
    return (
      <motion.button key={p.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease }}
        disabled={curated} onClick={() => setPicked(p)}
        className={cx('flex items-center gap-3 rounded-[20px] border border-line bg-surface/60 p-2.5 pr-3 text-left', curated && 'opacity-60')}>
        <Cover hue={p.hue} icon={placeIcon(p)} iconSize={20} className="size-12 shrink-0" rounded="rounded-[12px]" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px]">{p.name}</p>
          <p className="truncate text-xs text-mute">{p.tagline} · {p.hood}</p>
        </div>
        <span className={cx('shrink-0 rounded-full px-2 py-1 text-[11px]', curated ? 'bg-accent/15 text-accent' : 'bg-white/[0.06] text-mute')}>{curated ? 'já curado' : 'indicar'}</span>
      </motion.button>
    )
  }

  const footer = picked && conf ? (
    <div className="grid gap-2">
      <Button size="lg" className="w-full" icon={<Check size={16} />} disabled={!conf.niches.length || !verdict || sending} onClick={save}>{sending ? 'Enviando…' : !verdict ? 'Diga como foi pra curar' : 'Curar e avaliar'}</Button>
    </div>
  ) : null

  return (
    <Page footer={footer}>
      <TopBar title="Indicar um lugar" />
      <div className="px-5">
        <h1 className="font-serif text-[40px] leading-[0.95] tracking-tight">Que lugar você<br /><em className="text-accent">indicaria?</em></h1>
        <p className="mt-3 text-[14px] text-mute">Só entra no rolê o que alguém conhece de verdade. Busque, diga como é, e ele passa a aparecer pra quem procura algo assim.</p>
        {count > 0 && <p className="mt-2 text-[13px] text-accent">Você já indicou {count} {count === 1 ? 'lugar' : 'lugares'} agora. Valeu!</p>}

        <AnimatePresence>
          {done && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={cx('mt-4 rounded-[18px] p-3 text-[13px]', done.status === 'revisao' ? 'bg-amber-400/10 text-amber-200' : 'bg-accent/10 text-accent')}>
              {done.status === 'revisao' ? `${done.name} vai passar por uma revisão rápida (${done.motivo}).` : `${done.name} entrou no catálogo do rolê ✓`}
              {done.photos && <span className="mt-1 block text-[12px] opacity-80">{done.photos}.</span>}
              <button onClick={() => setDone(null)} className="float-right text-mute" aria-label="Fechar"><X size={14} /></button>
            </motion.div>
          )}
        </AnimatePresence>

        {!picked && (
          <>
            <label className="mt-5 flex items-center gap-2 rounded-full border border-line bg-surface px-4">
              <Search size={15} className="text-mute" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setGoogle(null); setGMsg('') }} placeholder="Nome do lugar ou link do TikTok" aria-label="Buscar lugar" autoFocus={!fHood}
                className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
            </label>
            {isLink && (
              <button onClick={readLink} disabled={reading} className="mt-3 flex w-full items-center gap-3 rounded-[20px] border border-dashed border-accent/40 px-4 py-3 text-left">
                <Sparkles size={18} className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1"><span className="block text-[14px]">{reading ? 'Lendo o vídeo…' : 'Achar o lugar desse vídeo'}</span><span className="block text-[11px] text-mute">A IA lê a legenda do TikTok; o vídeo vai junto pra ficha</span></span>
              </button>
            )}
            {video && !isLink && <p className="mt-3 text-[12px] text-accent">Vídeo de @{video.author || 'tiktok'} vai junto pra ficha do lugar.</p>}
            {!q && !fHood && results.length > 0 && <p className="mt-4 text-[12px] uppercase tracking-[0.14em] text-mute">Perto de você e ainda sem curadoria</p>}
            {!q && !fHood && !results.length && <p className="mt-3 text-[12px] text-faint">Dica: dá pra colar o link de um vídeo do TikTok aqui.</p>}
            {!q && fHood && <p className="mt-4 text-[12px] uppercase tracking-[0.14em] text-mute">Você conhece algum destes? {fNiche ? `${nicheLabel(fNiche)} · ` : ''}{fHood}</p>}
            <div className="mt-3 grid gap-2"><AnimatePresence initial={false}>{results.map(row)}</AnimatePresence></div>
            {results.some((p) => p.curation === 'base') && <p className="mt-2 text-right text-[11px] text-faint">Dados de lugares: Google Maps</p>}
            {placesEnabled() && q.trim().length >= 3 && !google && !isLink && (
              <button onClick={() => searchG()} className="mt-4 flex w-full items-center gap-3 rounded-[20px] border border-dashed border-white/15 px-4 py-3 text-left">
                <MapPin size={18} className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1"><span className="block truncate text-[14px]">Não achou? Buscar “{q.trim()}” no Google Maps</span><span className="block text-[11px] text-mute">{searchesLeftToday()} buscas hoje neste celular</span></span>
              </button>
            )}
            {gMsg && <p className="mt-3 text-center text-[13px] text-mute">{gMsg}</p>}
            {google && google.length > 0 && (
              <>
                <p className="mb-2 mt-5 text-[12px] uppercase tracking-[0.14em] text-mute">No Google Maps</p>
                <div className="grid gap-2">{google.map((p) => row(placeById.get(p.id) ?? p))}</div>
                <p className="mt-2 text-right text-[11px] text-faint">Dados de lugares: Google Maps</p>
              </>
            )}
          </>
        )}

        {picked && conf && (
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease }} className="mt-5 pb-4">
            <div className="flex items-center gap-3 rounded-[20px] bg-surface p-3">
              <Cover hue={picked.hue} icon={placeIcon(picked)} iconSize={20} className="size-12 shrink-0" rounded="rounded-[12px]" />
              <input value={conf.name} onChange={(e) => setConf({ ...conf, name: e.target.value })} maxLength={80} aria-label="Nome do lugar"
                className="min-w-0 flex-1 bg-transparent font-serif text-[22px] outline-none" />
              <button onClick={() => setPicked(null)} aria-label="Trocar" className="grid size-8 place-items-center rounded-full bg-white/[0.06]"><X size={14} /></button>
            </div>
            <p className="mt-1 px-1 text-[12px] text-faint">{picked.hood}{picked.mapsUrl && <> · <a href={picked.mapsUrl} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">ver no Maps</a></>}</p>

            <p className="mb-2 mt-5 text-[11px] uppercase tracking-[0.14em] text-mute">Você foi lá. Como foi?</p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Sua avaliação">
              {([['amei', 'Amei', '😍'], ['ok', 'Foi bom', '🙂']] as const).map(([v, l, e]) => (
                <button key={v} role="radio" aria-checked={verdict === v} onClick={() => setVerdict(v)}
                  className={cx('flex h-12 items-center justify-center gap-2 rounded-[16px] border text-[15px]', verdict === v ? 'border-accent bg-accent/10 text-ink' : 'border-line text-mute')}>
                  <span aria-hidden>{e}</span>{l}
                </button>
              ))}
            </div>
            {verdict && <ReviewDetailsInput value={det} onChange={setDet} />}
            <p className="mt-1.5 text-[11px] text-faint">Vira a primeira avaliação do lugar na comunidade. Não curtiu? Então não é pra curadoria: <Link to={`/lugar/${picked.id}`} className="text-accent">avalie pela página do lugar</Link>.</p>

            <p className="mb-2 mt-5 text-[11px] uppercase tracking-[0.14em] text-mute">Como é? (a IA marca pra você)</p>
            <input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={200} placeholder="Ex.: drinks autorais, som baixo, ótimo pra date" aria-label="Comentário"
              className="h-12 w-full rounded-[16px] border border-line bg-bg px-4 text-[15px] outline-none placeholder:text-faint focus:border-accent/50" />
            <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink/80">
              <Sparkles size={12} className={cx('text-accent', ai.busy && 'animate-pulse')} />
              <span className="text-mute">Entendi:</span> {[...conf.niches.map(nicheLabel), ...conf.vibes.map(vibeLabel), ...conf.occasions.map(occasionLabel)].join(' · ') || '—'}
            </p>
            {ai.flag && <p className="mt-1 text-[11px] text-amber-300">Esse texto vai pra revisão da curadoria ({ai.flag}).</p>}

            <p className="mb-2 mt-5 text-[11px] uppercase tracking-[0.14em] text-mute">Estilo (até 3)</p>
            <div className="flex flex-wrap gap-1.5">{NICHES.map((n) => <Chip key={n.id} active={conf.niches.includes(n.id)} onClick={() => setConf({ ...conf, niches: toggle(conf.niches, n.id, 3) })}>{n.label}</Chip>)}</div>
            <p className="mb-2 mt-4 text-[11px] uppercase tracking-[0.14em] text-mute">Vibe (até 2)</p>
            <div className="flex flex-wrap gap-1.5">{VIBES.map((v) => <Chip key={v.id} active={conf.vibes.includes(v.id)} onClick={() => setConf({ ...conf, vibes: toggle(conf.vibes, v.id, 2) })}>{v.label}</Chip>)}</div>
            <p className="mb-2 mt-4 text-[11px] uppercase tracking-[0.14em] text-mute">Bom para (até 3)</p>
            <div className="flex flex-wrap gap-1.5">{OCCASIONS.map((o) => <Chip key={o.id} active={conf.occasions.includes(o.id)} onClick={() => setConf({ ...conf, occasions: toggle(conf.occasions, o.id, 3) })}>{o.label}</Chip>)}</div>
            <p className="mb-2 mt-4 text-[11px] uppercase tracking-[0.14em] text-mute">Quanto se gasta por pessoa</p>
            <div className="flex flex-wrap gap-1.5">{PRICES.map((p) => <Chip key={p.v} active={conf.price === p.v} onClick={() => setConf({ ...conf, price: p.v })}>{p.l}</Chip>)}</div>
            <p className="mt-3 text-[11px] text-faint">Preço atual: {priceLabel(conf.price)}</p>

            <p className="mb-2 mt-5 text-[11px] uppercase tracking-[0.14em] text-mute">Fotos do lugar ({shots.length}/{maxShots})</p>
            {shots.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {shots.map((d, i) => (
                  <div key={i} className="relative size-20 overflow-hidden rounded-[12px]">
                    <img src={d} alt="" className="size-full object-cover" />
                    <button aria-label="Tirar foto" onClick={() => setShots(shots.filter((_, j) => j !== i))} className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-black/70"><X size={12} /></button>
                  </div>
                ))}
              </div>
            )}
            {shots.length < maxShots && (
              <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-dashed border-white/20 text-[13px]">
                <Camera size={15} className="text-accent" />Adicionar fotos
                <input type="file" accept="image/*" multiple className="sr-only" onChange={async (e) => {
                  const fs = [...(e.target.files ?? [])].slice(0, maxShots - shots.length)
                  e.target.value = ''
                  const out: string[] = []
                  for (const f of fs) { try { out.push(await shrink(f)) } catch { /* ilegível */ } }
                  setShots((cur) => [...cur, ...out].slice(0, maxShots))
                }} />
              </label>
            )}
            <p className="mt-1.5 text-[11px] text-faint">Fotos suas do lugar. A IA avalia e só as boas entram no carrossel.</p>
          </motion.div>
        )}

        {!picked && (
          <div className="mt-8 flex justify-between pb-6 text-[13px]">
            <Link to="/fundador" className="hit text-mute underline-offset-4 hover:text-ink hover:underline">O que falta curar?</Link>
            <button onClick={() => nav('/')} className="hit text-mute underline-offset-4 hover:text-ink hover:underline">Ir pro início</button>
          </div>
        )}
      </div>
    </Page>
  )
}
