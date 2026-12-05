import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ThumbsDown, Users } from 'lucide-react'
import type { Place, RequestDetail, VoteTally } from '../lib/types'
import { pushApproval, pushAvail, voicesFor } from '../data/remote'
import { track } from '../lib/track'
import { cx } from '../ui/primitives'

/* Backlog dez/2026 na votação:
   N13 "não topo": cada pessoa pode vetar quantas opções quiser; desempata o líder e marca opção rejeitada.
   N4  compatibilidade: "combina com X de Y da turma" a partir dos estilos do perfil de quem participa (anônimo).
   N3  quando todo mundo pode: dias livres de cada um nas próximas 2 semanas.
   N16 voz do curador: a frase de quem curou aparece no card. */

type Ex = NonNullable<RequestDetail['extra']>
const vetoList = (ex: Ex | null | undefined, placeId: string) => (ex?.approvals ?? []).filter((x) => x.placeId === placeId && x.val === -1)

/** quantas pessoas estão de fato na votação (perfis + quem votou com nome) */
export function crowdOf(d: RequestDetail) {
  const names = new Set(d.tally.flatMap((t) => t.voters))
  for (const a of d.extra?.approvals ?? []) names.add(a.voter)
  return Math.max(d.extra?.participants.length ?? 0, names.size)
}
/** opção que a maioria vetou (2+ vetos e mais da metade da turma): não pode liderar */
export function isRejected(d: RequestDetail, placeId: string) {
  const n = vetoList(d.extra, placeId).length
  return n >= 2 && n * 2 > crowdOf(d)
}
/** líder: mais votos; empate → menos "não topo"; opção rejeitada pela maioria nunca lidera */
export function leaderOf(d: RequestDetail | undefined, tally: VoteTally[]) {
  if (!d) return undefined
  return [...tally].filter((t) => t.count > 0 && !isRejected(d, t.placeId))
    .sort((a, b) => b.count - a.count || vetoList(d.extra, a.placeId).length - vetoList(d.extra, b.placeId).length)[0]
}

/** botão "não topo" dentro do card da opção (span: o card inteiro já é botão de voto) */
export function VetoChip({ d, placeId, voter, onNeedName }: { d: RequestDetail; placeId: string; voter: string; onNeedName: () => void }) {
  const qc = useQueryClient()
  const ex = d.extra
  const [busy, setBusy] = useState(false)
  if (!ex?.online || d.request.status === 'decidido' || ex.canVote === false) return null
  const list = vetoList(ex, placeId)
  const mine = list.some((x) => x.mine)
  const rejected = isRejected(d, placeId)
  async function toggle(e: React.SyntheticEvent) {
    e.stopPropagation()
    if (!voter.trim()) { onNeedName(); return }
    if (busy) return
    setBusy(true)
    await pushApproval(d.request.id, placeId, mine ? 0 : -1, voter.trim())
    track('veto', { on: !mine })
    await qc.invalidateQueries({ queryKey: ['request', d.request.id] })
    setBusy(false)
  }
  return (
    <span className="mt-1.5 flex flex-wrap items-center gap-2">
      <span role="button" tabIndex={0} aria-pressed={mine} onClick={toggle} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggle(e) }}
        className={cx('hit inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors', mine ? 'border-rose-300/60 bg-rose-300/10 text-rose-200' : 'border-line text-mute')}>
        <ThumbsDown size={11} />{mine ? 'Você não topa' : 'Não topo'}{list.length > 0 && <span>· {list.length}</span>}
      </span>
      {rejected && <span className="text-[11px] text-rose-200/90">a maioria não topa</span>}
      {!rejected && list.length > 0 && !mine && <span className="truncate text-[11px] text-faint">{list.map((x) => x.voter).slice(0, 3).join(', ')} não {list.length === 1 ? 'topa' : 'topam'}</span>}
    </span>
  )
}

/** "combina com X de Y da turma": estilos do perfil de quem participa × estilos do lugar (sem dizer de quem é cada um) */
export function FitLine({ d, place }: { d: RequestDetail; place: Place }) {
  const tastes = d.extra?.tastes ?? []
  if (tastes.length < 2 || !place.niches.length) return null
  const fit = tastes.filter((t) => t.some((n) => place.niches.includes(n as Place['niches'][number]))).length
  if (!fit) return null
  return <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink/70"><Users size={11} className="text-accent" />combina com {fit} de {tastes.length} da turma</p>
}

/** frase do curador por lugar (uma consulta pra votação inteira) */
export function useVoices(ids: string[]) {
  const key = ids.slice().sort().join(',')
  return (useQuery({ queryKey: ['voices', key], queryFn: () => voicesFor(ids), enabled: ids.length > 0, staleTime: 10 * 60_000 }).data ?? {}) as Record<string, { name: string; text: string }>
}
export function VoiceLine({ v }: { v?: { name: string; text: string } }) {
  if (!v) return null
  return <p className="mt-0.5 line-clamp-2 text-[11px] text-ink/80"><span className="text-accent">“</span>{v.text}<span className="text-accent">”</span> <span className="text-faint">— {v.name.split(' ')[0]}, curadoria</span></p>
}

const iso = (t: Date) => t.toLocaleDateString('en-CA')
const DOW = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
/** próximos 14 dias a partir de hoje (data local) */
function nextDays() {
  const out: Date[] = []
  const now = new Date()
  for (let i = 0; i < 14; i++) out.push(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i))
  return out
}

/** quando todo mundo pode: cada pessoa marca os dias livres; o melhor dia aparece e a autora vira horário com um toque */
export function AvailBlock({ d, voter, onNeedName, onPropose }: { d: RequestDetail; voter: string; onNeedName: () => void; onPropose: (date: string) => void }) {
  const qc = useQueryClient()
  const ex = d.extra
  const days = useMemo(nextDays, [])
  const remoteMine = useMemo(() => new Set(ex?.avail.find((x) => x.mine)?.days ?? []), [ex])
  const [mine, setMine] = useState<Set<string> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  if (!ex?.online || d.request.status === 'decidido' || ex.canVote === false) return null
  const cur = mine ?? remoteMine
  const others = ex.avail.filter((x) => !x.mine)
  const countOf = (day: string) => others.filter((x) => x.days.includes(day)).length + (cur.has(day) ? 1 : 0)
  const people = others.length + (cur.size ? 1 : 0)
  const best = people >= 2 ? days.map((x) => iso(x)).sort((a, b) => countOf(b) - countOf(a))[0] : null
  const bestN = best ? countOf(best) : 0
  function toggle(day: string) {
    if (!voter.trim()) { onNeedName(); return }
    const next = new Set(cur)
    if (next.has(day)) next.delete(day); else next.add(day)
    setMine(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      await pushAvail(d.request.id, [...next], voter.trim())
      track('avail_set', { n: next.size })
      await qc.invalidateQueries({ queryKey: ['request', d.request.id] })
    }, 700)
  }
  const fmt = (s: string) => { const [y, m, dd] = s.split('-').map(Number); const t = new Date(y, m - 1, dd); return `${DOW[t.getDay()]} ${dd}/${m}` }
  return (
    <section className="mt-7 px-5">
      <p className="mb-1 flex items-center gap-2 text-[13px] uppercase tracking-[0.14em] text-mute"><CalendarDays size={13} />Quando todo mundo pode</p>
      <p className="mb-2.5 text-[12px] text-faint">Marque os dias livres. O dia que junta mais gente aparece aqui.</p>
      <div className="-mx-5 flex gap-1.5 overflow-x-auto px-5 pb-1">
        {days.map((t) => {
          const k = iso(t), on = cur.has(k), n = countOf(k)
          return (
            <button key={k} aria-pressed={on} onClick={() => toggle(k)}
              className={cx('flex w-[52px] shrink-0 flex-col items-center rounded-[16px] border py-2 transition-colors', on ? 'border-accent bg-accent/10' : 'border-line bg-surface/60', k === best && bestN >= 2 && !on && 'border-accent/50')}>
              <span className="text-[10px] uppercase text-mute">{DOW[t.getDay()]}</span>
              <span className="font-serif text-[20px] leading-tight">{t.getDate()}</span>
              <span className={cx('text-[10px]', n ? 'text-accent' : 'text-faint')}>{n || '·'}</span>
            </button>
          )
        })}
      </div>
      {best && bestN >= 2 && (
        <div className="mt-2 flex items-center gap-2 rounded-[16px] bg-accent/[0.07] px-3 py-2 text-[13px]">
          <span className="flex-1"><b className="font-medium">{fmt(best)}</b>: {bestN} de {people} podem</span>
          {d.request.authorId === 'me' && <button onClick={() => { onPropose(best); track('avail_propose', {}) }} className="text-[12px] font-medium text-accent">Pôr nos horários</button>}
        </div>
      )}
    </section>
  )
}
