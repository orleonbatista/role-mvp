import { useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { Link, useNavigate } from 'react-router'
import { BookHeart, CalendarHeart, Compass, Swords } from 'lucide-react'
import { anchors, weekly } from '../data/remote'
import { loadTrilhas } from '../data/trilhas'
import { placeById } from '../data/seeds/places'
import { track } from '../lib/track'
import { ease } from '../ui/motion'
import { placeIcon } from '../ui/placeIcon'
import { Avatar, Cover, SectionTitle } from '../ui/primitives'

/* Home, backlog dez/2026: rolês da semana (N1), trilhas por ocasião e patrocinada (N2/N11),
   curadores-âncora (N17) e atalhos pra aberto agora (N5), este-ou-aquele (N6) e diário (N15). */

export function WeeklyStrip() {
  const q = useQuery({ queryKey: ['weekly'], queryFn: weekly, staleTime: 5 * 60_000 })
  const items = (q.data?.items ?? []).filter((x) => placeById.has(x.placeId))
  if (!items.length) return null
  return (
    <section className="mt-9">
      <SectionTitle aside={<Link to="/semana" className="hit text-xs text-accent">ver e mandar →</Link>}>
        <span className="inline-flex items-center gap-2"><CalendarHeart size={16} className="text-accent" />Rolês da semana</span>
      </SectionTitle>
      <div className="no-scrollbar flex snap-x gap-3 overflow-x-auto px-5 pb-1">
        {items.map((x, i) => {
          const p = placeById.get(x.placeId)!
          return (
            <motion.div key={x.placeId} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0, transition: { delay: i * 0.05, duration: 0.5, ease } }} className="snap-start">
              <Link to={`/lugar/${p.id}`} onClick={() => track('weekly_open', { id: p.id })} className="flex w-[260px] shrink-0 gap-3 rounded-[22px] border border-accent/20 bg-accent/[0.05] p-3">
                <Cover hue={p.hue} icon={placeIcon(p)} iconSize={22} className="size-14 shrink-0" rounded="rounded-[14px]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px]">{p.name}</p>
                  <p className="line-clamp-2 text-[12px] leading-snug text-ink/80">“{x.note}”</p>
                  <p className="mt-1 truncate text-[11px] text-faint">— {x.by.name.split(' ')[0]}{x.by.anchor ? `, ${x.by.anchor}` : ''}</p>
                </div>
              </Link>
            </motion.div>
          )
        })}
      </div>
      {!q.data?.current && <p className="mt-1.5 px-5 text-[11px] text-faint">Seleção da semana passada: a curadoria escolhe os novos toda semana.</p>}
    </section>
  )
}

export function TrilhasStrip() {
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['trilhas'], queryFn: loadTrilhas, staleTime: 30 * 60_000 })
  const list = q.data?.trilhas ?? []
  if (!list.length) return null
  return (
    <section className="mt-9">
      <SectionTitle>Trilhas prontas</SectionTitle>
      <p className="-mt-2 mb-3 px-5 text-[12px] text-faint">Um toque e vira votação: a IA monta as opções, a turma escolhe.</p>
      <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-1">
        {list.map((t) => (
          <button key={t.id} onClick={() => {
            track('trilha_open', { id: t.id, sponsored: !!t.patrocinio })
            const qs = new URLSearchParams({ t: t.texto })
            if (t.patrocinio?.lugar && placeById.has(t.patrocinio.lugar)) qs.set('lugar', t.patrocinio.lugar)
            nav(`/novo?${qs}`)
          }} className="flex w-[150px] shrink-0 flex-col items-start rounded-[20px] border border-line bg-surface/60 p-3 text-left">
            <span className="text-[22px]">{t.emoji}</span>
            <span className="mt-1 text-[14px] leading-tight">{t.titulo}</span>
            {t.patrocinio && <span className="mt-1 text-[10px] uppercase tracking-[0.1em] text-faint">patrocinado · {t.patrocinio.nome}</span>}
          </button>
        ))}
      </div>
    </section>
  )
}

export function AnchorsStrip() {
  const q = useQuery({ queryKey: ['anchors'], queryFn: anchors, staleTime: 30 * 60_000 })
  const list = q.data ?? []
  if (!list.length) return null
  return (
    <section className="mt-9">
      <SectionTitle aside={<Link to="/curadores" className="hit text-xs text-accent">todos →</Link>}>Quem manda bem em…</SectionTitle>
      <div className="no-scrollbar flex gap-3 overflow-x-auto px-5 pb-1">
        {list.map((a) => (
          <Link key={a.pid} to={`/u/${a.pid}`} className="flex w-[120px] shrink-0 flex-col items-center rounded-[20px] bg-surface/60 p-3 text-center">
            <Avatar name={a.name} hue={200} size={48} />
            <span className="mt-2 w-full truncate text-[13px]">{a.name.split(' ')[0]}</span>
            <span className="w-full truncate text-[11px] text-accent">{a.area}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}

export function ExploreRow() {
  const items = [
    { to: '/agora', icon: <Compass size={16} />, label: 'Aberto agora', sub: 'perto de você' },
    { to: '/comparar', icon: <Swords size={16} />, label: 'Este ou aquele', sub: 'seu ranking' },
    { to: '/diario', icon: <BookHeart size={16} />, label: 'Diário', sub: 'seus rolês' },
  ]
  return (
    <div className="mt-4 grid grid-cols-3 gap-2 px-5">
      {items.map((x) => (
        <Link key={x.to} to={x.to} onClick={() => track('explore_open', { to: x.to })} className="rounded-[18px] border border-line bg-surface/50 p-3">
          <span className="text-accent">{x.icon}</span>
          <span className="mt-1.5 block text-[13px] leading-tight">{x.label}</span>
          <span className="block text-[11px] text-faint">{x.sub}</span>
        </Link>
      ))}
    </div>
  )
}
