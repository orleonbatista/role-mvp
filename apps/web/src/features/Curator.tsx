import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { motion } from 'motion/react'
import { useQuery } from '@tanstack/react-query'
import { CalendarCheck, Camera, Compass, Crown, Eye, Flag, Gem, Lock, Map, MapPin, Medal, Star, Ticket, Trophy } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { avatarUrl, curators, myCurator, type CuratorBadge, type CuratorChip, type CuratorProfile } from '../data/remote'
import { Avatar, EmptyState, Page, Skeleton, TopBar, cx } from '../ui/primitives'
import { Sheet } from '../ui/Sheet'
import { celebrate } from '../ui/Celebrate'
import { ease } from '../ui/motion'

/* Curadoria: nível (por XP do que a comunidade aceitou) e badges. Regras no servidor (apps/api/curator.mjs):
   indicação aceita 30 · evento aprovado 20 · revisão de curado 15 · avaliação aprovada 10 · foto aprovada 5. */

const ICON: Record<string, LucideIcon> = { pin: MapPin, compass: Compass, map: Map, star: Star, eye: Eye, camera: Camera, ticket: Ticket, gem: Gem, calendar: CalendarCheck, flag: Flag }
// cor por nível: do neutro ao destaque do app
const LEVEL_TONE = ['text-mute', 'text-sky-300', 'text-accent', 'text-amber-300', 'text-fuchsia-300', 'text-orange-300']
const LEVEL_ICON = [Compass, Eye, Medal, Star, Crown, Trophy]

export function LevelChip({ c, className }: { c?: CuratorChip | null; className?: string }) {
  if (!c || c.level < 1) return null
  const I = LEVEL_ICON[c.level] ?? Medal
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px]', LEVEL_TONE[c.level], className)}>
      <I size={11} />{c.name}
    </span>
  )
}

const LEVEL_BG = ['bg-white/10', 'bg-sky-400', 'bg-accent', 'bg-amber-400', 'bg-fuchsia-400', 'bg-orange-400']

/** selo de curador ao lado do @ (ou sobre a foto): só a partir de Olheiro; toque explica o nível */
export function CuratorSeal({ c, size = 18, overlay, className }: { c?: Pick<CuratorChip, 'level' | 'name' | 'xp'> | null; size?: number; overlay?: boolean; className?: string }) {
  const [open, setOpen] = useState(false)
  if (!c || c.level < 1) return null
  const I = LEVEL_ICON[c.level] ?? Medal
  return (
    <>
      <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true) }}
        aria-label={`Selo de curador: ${c.name}`} title={c.name}
        className={cx('inline-grid shrink-0 place-items-center rounded-full text-black ring-2 ring-bg', LEVEL_BG[c.level], overlay && 'absolute -bottom-0.5 -left-0.5', className)}
        style={{ width: size, height: size }}>
        <I size={Math.round(size * 0.58)} strokeWidth={2.4} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <div className="text-center">
          <span className={cx('mx-auto grid size-16 place-items-center rounded-full text-black', LEVEL_BG[c.level])}><I size={28} /></span>
          <p className="mt-3 text-[11px] uppercase tracking-[0.12em] text-mute">selo de curador · nível {c.level}</p>
          <p className="font-serif text-[30px] leading-tight">{c.name}</p>
          <p className="mt-1 text-[14px] text-mute">{c.xp} xp com o que indicou, avaliou e revisou e a comunidade aceitou.</p>
          <Link to="/curadores" onClick={() => setOpen(false)} className="mt-4 inline-block text-[13px] text-accent underline-offset-4 hover:underline">ver os curadores da cidade</Link>
        </div>
      </Sheet>
    </>
  )
}

export function BadgeGrid({ badges, onlyEarned }: { badges: CuratorBadge[]; onlyEarned?: boolean }) {
  const [open, setOpen] = useState<CuratorBadge | null>(null)
  const list = onlyEarned ? badges.filter((b) => b.earned) : [...badges].sort((a, b) => Number(b.earned) - Number(a.earned) || b.cur / b.goal - a.cur / a.goal)
  if (!list.length) return null
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {list.map((b) => {
          const I = ICON[b.icon] ?? Medal
          return (
            <button key={b.id} onClick={() => setOpen(b)} aria-label={b.name}
              className={cx('flex min-w-0 flex-col items-center gap-1.5 rounded-[18px] border px-2 py-3 text-center', b.earned ? 'border-accent/40 bg-accent/[0.06]' : 'border-line bg-surface/60')}>
              <span className={cx('relative grid size-10 place-items-center rounded-full', b.earned ? 'bg-accent text-accent-ink' : 'bg-white/[0.05] text-faint')}>
                <I size={18} />
                {!b.earned && <Lock size={10} className="absolute -bottom-0.5 -right-0.5 rounded-full bg-surface p-[1px] text-faint" />}
              </span>
              <span className={cx('w-full truncate text-[11px] leading-tight', b.earned ? 'text-ink' : 'text-mute')}>{b.name}</span>
              {!b.earned && <span className="text-[10px] text-faint">{b.cur}/{b.goal}</span>}
            </button>
          )
        })}
      </div>
      <Sheet open={!!open} onClose={() => setOpen(null)}>
        {open && (
          <div className="text-center">
            {(() => { const I = ICON[open.icon] ?? Medal; return <span className={cx('mx-auto grid size-16 place-items-center rounded-full', open.earned ? 'bg-accent text-accent-ink' : 'bg-white/[0.06] text-faint')}><I size={28} /></span> })()}
            <p className="mt-3 font-serif text-[28px] leading-tight">{open.name}</p>
            <p className="mt-1 text-[14px] text-mute">{open.desc}</p>
            <p className={cx('mt-3 text-[13px]', open.earned ? 'text-accent' : 'text-faint')}>{open.earned ? 'Conquistado' : `Falta pouco: ${open.cur} de ${open.goal}`}</p>
          </div>
        )}
      </Sheet>
    </>
  )
}

/** cartão do nível: nome, XP, barra até o próximo e badges */
export function CuratorCard({ c, mine }: { c: CuratorProfile; mine?: boolean }) {
  const I = LEVEL_ICON[c.level.n] ?? Medal
  return (
    <div className="rounded-[22px] border border-line bg-surface/60 p-4">
      <div className="flex items-center gap-3">
        <span className={cx('grid size-12 shrink-0 place-items-center rounded-full bg-white/[0.06]', LEVEL_TONE[c.level.n])}><I size={22} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] uppercase tracking-[0.12em] text-mute">nível {c.level.n}</p>
          <p className="truncate font-serif text-[24px] leading-tight">{c.level.name}</p>
        </div>
        <span className="shrink-0 text-right"><span className="block font-serif text-[22px] leading-none">{c.xp}</span><span className="text-[10px] uppercase tracking-[0.12em] text-mute">xp</span></span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
        <motion.div className="h-full rounded-full bg-accent" initial={{ width: 0 }} animate={{ width: `${Math.round(c.progress * 100)}%` }} transition={{ duration: 1, ease }} />
      </div>
      <p className="mt-1.5 text-[12px] text-mute">
        {c.next ? `Faltam ${c.next.missing} xp pra ${c.next.name}` : 'Nível máximo. A cidade agradece.'}
      </p>
      {mine && c.xp === 0 && (
        <p className="mt-2 text-[12px] text-faint">Indique um lugar, avalie um rolê ou mande uma foto: o que a comunidade aceitar vira xp.</p>
      )}
      <div className="mt-4"><BadgeGrid badges={c.badges} onlyEarned={!mine} /></div>
      {mine && <Link to="/curadores" className="hit mt-3 block text-center text-[12px] text-mute underline-offset-4 hover:text-ink hover:underline">ver quem mais cura na cidade</Link>}
    </div>
  )
}

/** meu nível (perfil): busca no servidor e comemora badge ou nível novo uma vez */
export function MyCurator() {
  const q = useQuery({ queryKey: ['curator', 'me'], queryFn: myCurator, staleTime: 60_000 })
  const c = q.data
  useEffect(() => {
    if (!c) return
    const KEY = 'role.curator.seen'
    let seen: { level: number; badges: string[] } | null = null
    try { seen = JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { /* */ }
    const earned = c.badges.filter((b) => b.earned).map((b) => b.id)
    const fresh = earned.filter((id) => !seen?.badges.includes(id))
    // primeira visita só registra (não comemora o que já existia antes desta versão)
    if (seen) {
      if (c.level.n > seen.level) celebrate({ kind: 'cheers', title: `Você virou ${c.level.name}`, text: `${c.xp} xp de curadoria` })
      else if (fresh.length) { const b = c.badges.find((x) => x.id === fresh[0])!; celebrate({ kind: 'check', title: `Badge: ${b.name}`, text: b.desc }) }
    }
    try { localStorage.setItem(KEY, JSON.stringify({ level: c.level.n, badges: earned })) } catch { /* */ }
  }, [c])
  if (q.isLoading) return <Skeleton className="h-40" />
  if (!c) return null
  return <CuratorCard c={c} mine />
}

/** ranking de curadores (quem tem xp) */
export function CuratorsPage() {
  const q = useQuery({ queryKey: ['curators'], queryFn: curators })
  return (
    <Page>
      <TopBar title="Curadores" />
      <div className="px-5 pb-16">
        <p className="mb-4 text-[13px] text-mute">Quem mais indicou, avaliou e revisou lugares que a comunidade aceitou.</p>
        {q.isLoading && <div className="grid gap-2"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>}
        {q.isFetched && !q.data?.length && <EmptyState title="Ninguém pontuou ainda" text="Indique um lugar ou avalie um rolê e seja o primeiro curador da cidade." />}
        <div className="grid gap-2">
          {(q.data ?? []).map((p, i) => (
            <Link key={p.pid} to={`/u/${p.pid}`} className={cx('flex items-center gap-3 rounded-[18px] border px-3 py-2.5', p.me ? 'border-accent/50 bg-accent/[0.05]' : 'border-line')}>
              <span className="w-6 shrink-0 text-center font-serif text-[18px] text-mute">{i + 1}</span>
              <span className="relative shrink-0"><Avatar name={p.name} hue={p.hue} size={36} src={avatarUrl(p.pid, p.photo)} /><CuratorSeal c={p.curator} size={15} overlay /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px]">{p.name}{p.me ? ' (você)' : ''}</span>
                <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-mute"><LevelChip c={p.curator} />{p.curator.badges ? `${p.curator.badges} badges` : ''}</span>
              </span>
              <span className="shrink-0 text-right font-serif text-[18px] leading-none">{p.curator.xp}<span className="block text-[10px] uppercase tracking-[0.12em] text-mute">xp</span></span>
            </Link>
          ))}
        </div>
      </div>
    </Page>
  )
}
