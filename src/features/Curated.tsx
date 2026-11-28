import { ReviewDetailsInput, detailsPayload, emptyDetails } from './ReviewDetails'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Check, RefreshCw, Search, ShieldCheck, Store, ThumbsDown, Wrench } from 'lucide-react'
import { Button, EmptyState, Page, TopBar, cx } from '../ui/primitives'
import { Sheet } from '../ui/Sheet'
import { useToast } from '../ui/Toast'
import { celebrate } from '../ui/Celebrate'
import { places, isCurated } from '../mocks/seeds/places'
import { recurate } from '../mocks/remote'
import { useCreateReview, useSync } from '../lib/api'
import { ageLabel, curatedLabel, curationState, STATE_LABEL, useCurationMeta, type CurationState } from '../lib/curation'
import { nicheLabel } from '../lib/labels'
import { track } from '../lib/track'
import type { Niche, Place } from '../lib/types'

/* Lugares curados: a lista do que a comunidade (e a equipe) aprovou, com filtro por estilo, bairro e estado da
   curadoria. Curador vê o que precisa revisar e recura direto daqui: o serviço de um lugar muda de um ano pro outro. */
type Filter = 'todos' | 'revisar' | 'vencida'
const STATE_STYLE: Record<CurationState, string> = {
  'em-dia': 'bg-accent/15 text-accent', revisar: 'bg-amber-300/15 text-amber-200', vencida: 'bg-red-400/15 text-red-300', fora: 'bg-white/10 text-mute',
}

export default function CuratedPage() {
  const meta = useCurationMeta()
  const curator = !!useSync().data?.curator
  const [q, setQ] = useState('')
  const [niche, setNiche] = useState<Niche | null>(null)
  const [filter, setFilter] = useState<Filter>('todos')
  const [target, setTarget] = useState<Place | null>(null)
  void meta.data // re-renderiza quando as datas chegam do servidor

  const all = useMemo(() => places.filter((p) => isCurated(p) && p.kind !== 'evento' && !p.curationOff), [meta.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const niches = useMemo(() => [...new Set(all.flatMap((p) => p.niches))].sort((a, b) => nicheLabel(a).localeCompare(nicheLabel(b))), [all])
  const counts = useMemo(() => ({ revisar: all.filter((p) => curationState(p) === 'revisar').length, vencida: all.filter((p) => curationState(p) === 'vencida').length }), [all])
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const list = all
    .filter((p) => !niche || p.niches.includes(niche))
    .filter((p) => filter === 'todos' || curationState(p) === filter)
    .filter((p) => !q.trim() || norm(`${p.name} ${p.hood} ${p.tagline}`).includes(norm(q.trim())))
    // pra quem revisa: os mais antigos primeiro; pra quem só olha: em ordem alfabética
    .sort((a, b) => (filter !== 'todos' ? (a.curatedAt ?? 0) - (b.curatedAt ?? 0) : a.name.localeCompare(b.name)))

  return (
    <Page>
      <TopBar title="Lugares curados" />
      <div className="px-5 pb-16">
        <p className="text-[14px] text-mute">{all.length} lugares aprovados pela comunidade. A curadoria vale 12 meses: depois disso alguém da curadoria volta lá e confere se o lugar continua bom.</p>

        <label className="mt-4 flex h-11 items-center gap-2 rounded-full border border-line bg-white/[0.03] px-4">
          <Search size={16} className="text-mute" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome ou bairro" aria-label="Buscar nos curados" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" />
        </label>

        <div className="mt-3 flex gap-1 rounded-full bg-white/[0.05] p-1 text-[13px]" role="radiogroup" aria-label="Estado da curadoria">
          {([['todos', 'Todos'], ['revisar', `Revisar (${counts.revisar})`], ['vencida', `Vencidos (${counts.vencida})`]] as [Filter, string][]).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={filter === k} onClick={() => setFilter(k)} className={cx('h-8 flex-1 rounded-full', filter === k ? 'bg-surface-2 text-ink' : 'text-mute')}>{l}</button>
          ))}
        </div>

        <div className="no-scrollbar -mx-5 mt-3 flex gap-2 overflow-x-auto px-5">
          <button onClick={() => setNiche(null)} className={cx('h-9 shrink-0 rounded-full border px-3.5 text-[13px]', !niche ? 'border-accent text-accent' : 'border-line text-mute')}>Todos os estilos</button>
          {niches.map((n) => (
            <button key={n} onClick={() => setNiche(niche === n ? null : n)} className={cx('h-9 shrink-0 rounded-full border px-3.5 text-[13px]', niche === n ? 'border-accent text-accent' : 'border-line text-mute')}>{nicheLabel(n)}</button>
          ))}
        </div>

        {curator && counts.revisar + counts.vencida > 0 && filter === 'todos' && (
          <button onClick={() => setFilter(counts.vencida ? 'vencida' : 'revisar')} className="mt-4 flex w-full items-center gap-3 rounded-[18px] border border-amber-300/30 bg-amber-300/[0.06] px-4 py-3 text-left text-[13px]">
            <Wrench size={16} className="shrink-0 text-amber-200" />
            <span><b className="text-ink">{counts.revisar + counts.vencida} lugares pedem revisão.</b> Passou por lá? Conta se continua bom.</span>
          </button>
        )}

        <ul className="mt-4 grid gap-2">
          {list.map((p) => {
            const st = curationState(p)
            return (
              <li key={p.id} className="rounded-[20px] border border-line bg-surface p-4">
                <div className="flex items-start gap-3">
                  <Link to={`/lugar/${p.id}`} className="min-w-0 flex-1">
                    <span className="block truncate font-serif text-[22px] leading-tight">{p.name}</span>
                    <span className="block truncate text-[12px] text-mute">{[p.tagline, p.hood].filter(Boolean).join(' · ')}</span>
                  </Link>
                  <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[11px]', STATE_STYLE[st])}>{STATE_LABEL[st]}</span>
                </div>
                <div className="mt-2 flex items-center gap-2 text-[12px] text-faint">
                  <ShieldCheck size={13} className="text-accent/70" />
                  <span className="flex-1">{(() => { const l = curatedLabel(p); return l[0].toUpperCase() + l.slice(1) })()}</span>
                  {curator && <button onClick={() => { setTarget(p); track('recurate_open', { st }) }} className="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3 text-[12px] text-ink"><RefreshCw size={12} />Recurar</button>}
                </div>
              </li>
            )
          })}
        </ul>
        {!list.length && <EmptyState title="Nada com esse filtro" text={filter !== 'todos' ? 'Tudo revisado por aqui.' : 'Tente outro estilo ou bairro.'} />}
        {!curator && <p className="mt-6 text-center text-[12px] text-faint">Conhece bem algum estilo? <Link to="/indicar" className="text-accent">Indique um lugar</Link> e entre pra curadoria.</p>}
      </div>
      <RecurateSheet place={target} onClose={() => setTarget(null)} />
    </Page>
  )
}

/** curador revisita um lugar e diz como está hoje */
export function RecurateSheet({ place, onClose }: { place: Place | null; onClose: () => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const qc = useQueryClient()
  const send = async (v: 'mantem' | 'mudou' | 'piorou' | 'fechou') => {
    if (!place) return
    if (v === 'mudou' && !note.trim()) { toast('Conta em uma linha o que mudou'); return }
    setBusy(true)
    const r = await recurate(place.id, v, note.trim() || undefined)
    setBusy(false)
    track('recurate', { v, ok: !!r?.ok })
    if (!r?.ok) { toast('Não deu agora (precisa de conexão e perfil de curador)'); return }
    if (v === 'piorou' || v === 'fechou') { place.curationOff = v; toast(`${place.name} saiu da curadoria`) }
    else { place.curatedAt = r.at; place.curationOff = undefined; celebrate({ kind: 'check', title: 'Curadoria renovada', text: `${place.name} vale por mais 12 meses` }) }
    setNote(''); onClose()
    qc.invalidateQueries({ queryKey: ['curation-meta'] })
  }
  const opts: [typeof send extends (v: infer V) => unknown ? V : never, string, string, typeof Check][] = [
    ['mantem', 'Continua bom', 'Renova a curadoria por 12 meses', Check],
    ['mudou', 'Mudou algo', 'Continua curado, com a observação abaixo', Wrench],
    ['piorou', 'Piorou', 'Sai das recomendações', ThumbsDown],
    ['fechou', 'Fechou', 'Sai das recomendações', Store],
  ]
  return (
    <Sheet open={!!place} onClose={onClose}>
      {place && (
        <>
          <p className="font-serif text-[28px] leading-none">Recurar {place.name}</p>
          <p className="mt-1 text-[13px] text-mute">{place.curatedAt ? `Última revisão ${ageLabel(place.curatedAt)}` : `Curado ${ageLabel()}`}. Como ele está hoje?</p>
          <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} rows={2} placeholder="Observação (obrigatória se mudou algo): ex. trocou o cardápio, ficou mais caro, som mais alto…" aria-label="Observação"
            className="mt-4 w-full resize-none rounded-[16px] border border-line bg-white/[0.03] p-3 text-[14px] outline-none focus:border-accent" />
          <div className="mt-3 grid gap-2">
            {opts.map(([v, l, d, Icon]) => (
              <button key={v} disabled={busy} onClick={() => send(v)} className={cx('flex items-center gap-3 rounded-[16px] border px-4 py-3 text-left', v === 'mantem' ? 'border-accent/50 bg-accent/[0.06]' : v === 'mudou' ? 'border-line' : 'border-red-400/30')}>
                <Icon size={17} className={v === 'mantem' ? 'text-accent' : v === 'mudou' ? 'text-amber-200' : 'text-red-300'} />
                <span><span className="block text-[14px]">{l}</span><span className="block text-[12px] text-mute">{d}</span></span>
              </button>
            ))}
          </div>
          <Button variant="soft" className="mt-3 w-full" onClick={onClose}>Agora não</Button>
        </>
      )}
    </Sheet>
  )
}

/** avaliar um lugar direto (sem estar numa votação): amei / foi ok / não curti + comentário */
export function RatePlaceSheet({ place, onClose }: { place: Place | null; onClose: () => void }) {
  const [verdict, setVerdict] = useState<'amei' | 'ok' | 'nao-curti' | null>(null)
  const [note, setNote] = useState('')
  const [det, setDet] = useState(emptyDetails)
  const create = useCreateReview()
  const qc = useQueryClient()
  const toast = useToast()
  const send = async () => {
    if (!place || !verdict) return
    const r = await create.mutateAsync({ placeId: place.id, went: true, verdict, note: note.trim(), ...detailsPayload(det) }).catch(() => null)
    track('place_rated', { verdict, ok: !!r })
    if (!r) { toast('Não deu agora'); return }
    celebrate({ kind: 'check', title: 'Avaliação enviada', text: 'Vira a nota da comunidade' })
    setVerdict(null); setNote(''); setDet(emptyDetails()); onClose()
    qc.invalidateQueries({ queryKey: ['place-reviews', place.id] }); qc.invalidateQueries({ queryKey: ['place', place.id] })
  }
  return (
    <Sheet open={!!place} onClose={onClose}>
      {place && (
        <>
          <p className="font-serif text-[28px] leading-none">Como foi no {place.name}?</p>
          <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Sua avaliação">
            {([['amei', 'Amei', '😍'], ['ok', 'Foi ok', '🙂'], ['nao-curti', 'Não curti', '😕']] as const).map(([v, l, e]) => (
              <button key={v} role="radio" aria-checked={verdict === v} onClick={() => setVerdict(v)}
                className={cx('flex h-16 flex-col items-center justify-center rounded-[16px] border text-[13px]', verdict === v ? 'border-accent bg-accent/10 text-ink' : 'border-line text-mute')}>
                <span className="text-[20px]" aria-hidden>{e}</span>{l}
              </button>
            ))}
          </div>
          {verdict && <ReviewDetailsInput value={det} onChange={setDet} />}
          <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} rows={3} placeholder="Conta pra galera (opcional)" aria-label="Comentário"
            className="mt-3 w-full resize-none rounded-[16px] border border-line bg-white/[0.03] p-3 text-[14px] outline-none focus:border-accent" />
          <Button size="lg" className="mt-3 w-full" disabled={!verdict || create.isPending} onClick={send}>{create.isPending ? 'Enviando…' : 'Enviar avaliação'}</Button>
        </>
      )}
    </Sheet>
  )
}
