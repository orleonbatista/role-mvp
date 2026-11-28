import { useQuery } from '@tanstack/react-query'
import { Sparkles, UtensilsCrossed, Wine, ThumbsUp, ThumbsDown, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Place } from '../lib/types'
import type { LiveResult } from '../lib/gplaceLive'
import { placeSummaryLLM } from '../mocks/llm'
import { nicheLabel, vibeLabel } from '../lib/labels'
import { Skeleton } from '../ui/primitives'

/* Resumo do lugar: a IA compila o que a comunidade escreveu (avaliações, notas por item, indicação, curadoria) e,
   quando a ficha consultou o Google na hora, a descrição, o que o lugar serve e as avaliações de lá.
   Nada do Google é salvo: vai na chamada e o resumo fica só em memória (aqui e no PC). */
export function PlaceSummaryCard({ place, live, communityCount }: { place: Place; live?: LiveResult; communityCount: number }) {
  const waitLive = !!place.source && !live // espera a ficha do Google pra não gastar duas vezes a IA
  const talk = live?.ok ? live.info.talk : undefined
  const q = useQuery({
    queryKey: ['place-summary', place.id, communityCount, talk?.reviews.length ?? 0],
    queryFn: () => placeSummaryLLM({
      placeId: place.id, name: place.name, kind: place.kind, hood: place.hood, price: place.price,
      niches: place.niches.map(nicheLabel), vibes: place.vibes.map(vibeLabel),
      google: talk ? { editorial: talk.editorial, generative: talk.generative, serves: talk.serves, reviews: talk.reviews } : undefined,
    }),
    enabled: !waitLive,
    staleTime: Infinity, gcTime: 30 * 60_000, retry: false,
  })
  if (waitLive || q.isLoading) {
    return (
      <section className="mt-8 rounded-[22px] bg-surface p-4" aria-busy>
        <p className="flex items-center gap-1.5 text-[12px] uppercase tracking-[0.14em] text-mute"><Sparkles size={13} className="animate-pulse text-accent" />Lendo o que falam daqui…</p>
        <Skeleton className="mt-3 h-4 w-full" /><Skeleton className="mt-2 h-4 w-4/5" /><Skeleton className="mt-4 h-7 w-2/3" />
      </section>
    )
  }
  const d = q.data
  if (!d || 'empty' in d) return null // sem IA ou sem nada escrito sobre o lugar: some sem alarde
  const s = d.summary
  const src = [d.sources.comunidade && `${d.sources.comunidade} ${d.sources.comunidade === 1 ? 'opinião' : 'opiniões'} da comunidade`, d.sources.google && 'avaliações do Google'].filter(Boolean).join(' + ')
  return (
    <section className="mt-8 rounded-[22px] bg-surface p-4">
      <p className="flex items-center gap-1.5 text-[12px] uppercase tracking-[0.14em] text-mute"><Sparkles size={13} className="text-accent" />O que falam daqui</p>
      <p className="mt-2 text-[15px] leading-snug text-ink/90">{s.resumo}</p>
      <Row icon={<UtensilsCrossed size={14} />} label="Comida" items={s.comida} />
      <Row icon={<Wine size={14} />} label="Bebida" items={s.bebida} />
      <Row icon={<ThumbsUp size={14} />} label="Elogiam" items={s.elogios} />
      <Row icon={<ThumbsDown size={14} />} label="Criticam" items={s.criticas} muted />
      <Row icon={<Users size={14} />} label="Bom pra" items={s.bomPara} />
      <p className="mt-3 text-[11px] text-faint">Resumo feito por IA a partir de {src || 'dados do lugar'}. Pode errar; confira antes de ir.</p>
    </section>
  )
}

function Row({ icon, label, items, muted }: { icon: ReactNode; label: string; items: string[]; muted?: boolean }) {
  if (!items.length) return null
  return (
    <div className="mt-3">
      <p className="mb-1.5 flex items-center gap-1.5 text-[12px] text-mute">{icon}{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((t) => <span key={t} className={muted ? 'rounded-full border border-line px-2.5 py-1 text-[12px] text-mute' : 'rounded-full bg-white/[0.06] px-2.5 py-1 text-[12px]'}>{t}</span>)}
      </div>
    </div>
  )
}
