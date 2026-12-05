import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router'
import { BookHeart, CalendarHeart, ChevronLeft, Compass, LocateFixed, Send, Swords, Trophy } from 'lucide-react'
import { db } from '../db/db'
import { myCheckins, weekly } from '../data/remote'
import { isCurated, placeById, places } from '../data/seeds/places'
import { fmtKm, kmBetween, kmTo, openStatus } from '../lib/hours'
import { useProfile } from '../lib/api'
import { priceLabel, timeAgo, VERDICT_LABEL } from '../lib/labels'
import { shareLink } from '../lib/share'
import { track } from '../lib/track'
import type { Place } from '../lib/types'
import { placeIcon } from '../ui/placeIcon'
import { Button, Cover, EmptyState, Page, Skeleton, cx } from '../ui/primitives'
import { useToast } from '../ui/Toast'
import { canGoBack } from '../lib/nav'
import { readElo, saveElo, type Elo } from '../lib/elo'

/* Páginas do backlog dez/2026: /semana (N1), /agora (N5), /comparar (N6), /diario (N15). */

function Top({ title, icon, sub }: { title: string; icon: React.ReactNode; sub?: string }) {
  const nav = useNavigate()
  return (
    <header className="px-5 pt-safe-lg">
      <button onClick={() => (canGoBack() ? nav(-1) : nav('/'))} className="grid size-10 place-items-center rounded-full bg-white/[0.06]" aria-label="Voltar"><ChevronLeft size={18} /></button>
      <h1 className="mt-4 flex items-center gap-2 font-serif text-[34px] leading-none tracking-tight"><span className="text-accent">{icon}</span>{title}</h1>
      {sub && <p className="mt-2 text-[14px] text-mute">{sub}</p>}
    </header>
  )
}

function Row({ p, right, note }: { p: Place; right?: React.ReactNode; note?: React.ReactNode }) {
  return (
    <Link to={`/lugar/${p.id}`} className="flex items-center gap-3 rounded-[20px] bg-surface p-2.5 pr-4">
      <Cover hue={p.hue} icon={placeIcon(p)} iconSize={22} className="size-14 shrink-0" rounded="rounded-[14px]" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px]">{p.name}</p>
        <p className="truncate text-xs text-mute">{p.hood} · {priceLabel(p.price)}</p>
        {note}
      </div>
      {right}
    </Link>
  )
}

/* ---------- N1: rolês da semana ---------- */
export function SemanaPage() {
  const toast = useToast()
  const q = useQuery({ queryKey: ['weekly'], queryFn: weekly, staleTime: 5 * 60_000 })
  const items = (q.data?.items ?? []).filter((x) => placeById.has(x.placeId))
  return (
    <Page>
      <Top title="Rolês da semana" icon={<CalendarHeart size={26} />} sub="A curadoria escolhe toda segunda: lugares com motivo pra ir agora, cada um com o nome de quem indicou." />
      <div className="mt-6 grid gap-2.5 px-5">
        {q.isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}
        {!q.isLoading && !items.length && <EmptyState title="Ainda sem seleção" text="Os curadores ainda não escolheram os rolês desta semana. Volte na segunda!" />}
        {items.map((x) => {
          const p = placeById.get(x.placeId)!
          return (
            <div key={x.placeId} className="rounded-[22px] border border-line p-3">
              <Row p={p} />
              <p className="mt-2 px-1 font-serif text-[18px] leading-snug">“{x.note}”</p>
              <div className="mt-2 flex items-center gap-3 px-1 text-[12px]">
                <Link to={`/u/${x.by.pid}`} className="flex-1 truncate text-mute">— {x.by.name}{x.by.anchor ? ` · referência em ${x.by.anchor}` : ''}</Link>
                <Link to={`/novo?lugar=${encodeURIComponent(p.id)}`} onClick={() => track('weekly_vote', { id: p.id })} className="font-medium text-accent">Votar com a turma</Link>
              </div>
            </div>
          )
        })}
        {items.length > 0 && (
          <Button variant="soft" icon={<Send size={15} />} onClick={async () => {
            const text = `Rolês da semana no rolê.:\n${items.map((x) => `• ${placeById.get(x.placeId)!.name}: ${x.note}`).join('\n')}`
            const via = await shareLink({ text, url: `${location.origin}${import.meta.env.BASE_URL}semana?src=wa` }, toast)
            track('weekly_share', { via })
          }}>Mandar pro grupo</Button>
        )}
      </div>
    </Page>
  )
}

/* ---------- N5: aberto agora perto ---------- */
export function AgoraPage() {
  const { data: me } = useProfile()
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null)
  const [asking, setAsking] = useState(false)
  const [radius, setRadius] = useState(2)
  const from = pos ?? me?.home ?? null
  const list = useMemo(() => {
    return places.filter((p) => isCurated(p) && p.kind !== 'evento' && p.periods?.length && openStatus(p).open)
      .map((p) => ({ p, km: from ? kmBetween(from, p) : kmTo(me, p) }))
      .filter((x) => x.km !== undefined && x.km <= radius)
      .sort((a, b) => (a.km ?? 99) - (b.km ?? 99))
      .slice(0, 40)
  }, [from, radius, me])
  function locate() {
    if (!('geolocation' in navigator)) return
    setAsking(true)
    navigator.geolocation.getCurrentPosition((g) => { setPos({ lat: g.coords.latitude, lng: g.coords.longitude }); setAsking(false); track('agora_gps', {}) }, () => setAsking(false), { timeout: 10_000, maximumAge: 120_000 })
  }
  useEffect(() => { track('agora_open', {}) }, [])
  return (
    <Page>
      <Top title="Aberto agora" icon={<Compass size={26} />} sub={`Lugares curados abertos neste momento, até ${radius} km ${pos ? 'de onde você está' : me?.home ? `de ${me.home.label}` : 'de você'}.`} />
      <div className="mt-4 flex flex-wrap items-center gap-2 px-5">
        {!pos && <button onClick={locate} disabled={asking} className="flex h-9 items-center gap-1.5 rounded-full bg-accent px-3.5 text-[13px] text-accent-ink"><LocateFixed size={14} />{asking ? 'Localizando…' : 'Usar minha localização'}</button>}
        {[1, 2, 5].map((r) => (
          <button key={r} onClick={() => setRadius(r)} aria-pressed={radius === r} className={cx('h-9 rounded-full border px-3.5 text-[13px]', radius === r ? 'border-accent text-accent' : 'border-line text-mute')}>{r} km</button>
        ))}
      </div>
      <div className="mt-5 grid gap-2 px-5">
        {list.map(({ p, km }) => <Row key={p.id} p={p} right={<span className="text-right text-[11px] text-mute">{fmtKm(km)}<br /><span className="text-accent">{openStatus(p).label}</span></span>} />)}
        {!list.length && (
          <div className="rounded-[20px] border border-dashed border-line p-4 text-center text-[13px] text-faint">
            Nenhum lugar curado aberto nesse raio agora.
            <Link to={`/buscar?q=${encodeURIComponent('aberto agora perto de mim')}`} className="mt-2 block text-accent">Buscar no mapa todo →</Link>
          </div>
        )}
        <p className="mt-2 text-[11px] text-faint">Chegou em algum? Abra a ficha e faça check-in: ajuda a comunidade a saber o que está movimentado.</p>
      </div>
    </Page>
  )
}

/* ---------- N6: este ou aquele (ranking pessoal por comparação) ---------- */
export function CompararPage() {
  const nav = useNavigate()
  const reviews = useQuery({ queryKey: ['diary-reviews'], queryFn: () => db.reviews.toArray() })
  const been = useMemo(() => [...new Set((reviews.data ?? []).filter((r) => r.went).map((r) => r.placeId))].map((id) => placeById.get(id)).filter((p): p is Place => !!p), [reviews.data])
  const [elo, setElo] = useState<Elo>(readElo)
  const [pair, setPair] = useState<[Place, Place] | null>(null)
  const [n, setN] = useState(0)
  function next(list = been, e = elo) {
    if (list.length < 2) { setPair(null); return }
    // prioriza quem foi menos comparado e notas parecidas (a pergunta que mais informa)
    const sorted = [...list].sort(() => Math.random() - 0.5)
    const a = sorted[0]
    const b = sorted.slice(1).sort((x, y) => Math.abs((e[x.id] ?? 1000) - (e[a.id] ?? 1000)) - Math.abs((e[y.id] ?? 1000) - (e[a.id] ?? 1000)))[0]
    setPair([a, b])
  }
  useEffect(() => { if (!pair) next() }, [been.length]) // eslint-disable-line react-hooks/exhaustive-deps
  function pick(win: Place, lose: Place) {
    const ra = elo[win.id] ?? 1000, rb = elo[lose.id] ?? 1000
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400))
    const e = { ...elo, [win.id]: Math.round(ra + 32 * (1 - ea)), [lose.id]: Math.round(rb - 32 * (1 - ea)) }
    setElo(e); saveElo(e)
    setN((x) => x + 1); track('compare_pick', {})
    next(been, e)
  }
  const ranking = been.filter((p) => elo[p.id] !== undefined).sort((a, b) => (elo[b.id] ?? 0) - (elo[a.id] ?? 0))
  return (
    <Page>
      <Top title="Este ou aquele" icon={<Swords size={26} />} sub="Entre dois lugares onde você já foi, qual você prefere? Vira seu ranking pessoal e ajuda a IA a acertar seus pedidos." />
      {been.length < 2 ? (
        <div className="px-5 pt-6"><EmptyState title="Avalie pelo menos 2 rolês" text="Depois que você avaliar lugares onde foi, dá pra comparar aqui." action={<Button onClick={() => nav('/diario')}>Ver meu diário</Button>} /></div>
      ) : pair && (
        <div className="mt-6 grid grid-cols-2 gap-3 px-5">
          {pair.map((p, i) => (
            <button key={p.id} onClick={() => pick(p, pair[1 - i])} className="rounded-[24px] border border-line bg-surface p-3 text-left active:scale-[0.98]">
              <Cover hue={p.hue} icon={placeIcon(p)} iconSize={40} className="aspect-square w-full" rounded="rounded-[18px]" />
              <p className="mt-2 font-serif text-[20px] leading-tight">{p.name}</p>
              <p className="text-[12px] text-mute">{p.hood}</p>
            </button>
          ))}
          <button onClick={() => next()} className="col-span-2 py-2 text-[13px] text-mute">Não sei dizer · pular</button>
        </div>
      )}
      {ranking.length > 0 && (
        <section className="mt-6 px-5">
          <p className="mb-2 flex items-center gap-2 text-[13px] uppercase tracking-[0.14em] text-mute"><Trophy size={13} />Seu ranking{n ? ` · ${n} escolhas agora` : ''}</p>
          <ol className="grid gap-1.5">
            {ranking.map((p, i) => (
              <li key={p.id}><Link to={`/lugar/${p.id}`} className="flex items-center gap-3 rounded-[16px] bg-surface/60 px-3 py-2 text-[14px]"><span className="w-6 font-serif text-[18px] italic text-accent">{i + 1}</span><span className="flex-1 truncate">{p.name}</span><span className="text-[11px] text-faint">{p.hood}</span></Link></li>
            ))}
          </ol>
        </section>
      )}
    </Page>
  )
}
/* ---------- N15: diário ---------- */
export function DiarioPage() {
  const reviews = useQuery({ queryKey: ['diary-reviews'], queryFn: () => db.reviews.toArray() })
  const reqs = useQuery({ queryKey: ['diary-requests'], queryFn: () => db.requests.where('status').equals('decidido').toArray() })
  const checks = useQuery({ queryKey: ['my-checkins'], queryFn: myCheckins, staleTime: 60_000 })
  type Item = { at: number; place: Place | undefined; placeId: string; kind: 'review' | 'role' | 'checkin'; text: string; sub?: string; link: string }
  const items: Item[] = [
    ...(reviews.data ?? []).filter((r) => r.went).map((r) => ({ at: r.createdAt, placeId: r.placeId, place: placeById.get(r.placeId), kind: 'review' as const, text: r.verdict ? VERDICT_LABEL[r.verdict] : 'Foi', sub: r.note || undefined, link: `/lugar/${r.placeId}` })),
    ...(reqs.data ?? []).filter((r) => r.decidedPlaceId).map((r) => ({ at: r.createdAt, placeId: r.decidedPlaceId!, place: placeById.get(r.decidedPlaceId!), kind: 'role' as const, text: `Rolê fechado${r.decidedTime ? ` · ${r.decidedTime}` : ''}`, sub: `“${r.text}”`, link: `/r/${r.id}` })),
    ...(checks.data ?? []).map((c) => ({ at: c.at, placeId: c.placeId, place: placeById.get(c.placeId) ?? ({ name: c.name } as Place), kind: 'checkin' as const, text: 'Check-in', sub: undefined, link: `/lugar/${c.placeId}` })),
  ].sort((a, b) => b.at - a.at)
  const count = new Map<string, number>()
  for (const x of items) count.set(x.placeId, (count.get(x.placeId) ?? 0) + 1)
  const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => ({ p: placeById.get(id), n })).filter((x) => x.p && x.n > 1)
  const year = new Date().getFullYear()
  const thisYear = items.filter((x) => new Date(x.at).getFullYear() === year)
  return (
    <Page>
      <Top title="Diário" icon={<BookHeart size={26} />} sub="Seus rolês: o que fechou, onde você esteve e o que achou. Fica só com você." />
      <div className="mt-5 grid grid-cols-3 gap-2 px-5">
        {[{ k: `rolês em ${year}`, v: thisYear.filter((x) => x.kind === 'role').length }, { k: 'lugares', v: count.size }, { k: 'avaliações', v: items.filter((x) => x.kind === 'review').length }].map((s) => (
          <div key={s.k} className="rounded-[18px] bg-surface p-3"><p className="font-serif text-[26px] leading-none">{s.v}</p><p className="mt-1 text-[11px] text-mute">{s.k}</p></div>
        ))}
      </div>
      {top.length > 0 && <p className="mt-4 px-5 text-[13px] text-mute">Mais frequentes: {top.map((x) => `${x.p!.name} (${x.n}×)`).join(', ')}</p>}
      <div className="mt-5 grid gap-2 px-5">
        {!items.length && <EmptyState title="Seu diário está vazio" text="Feche um rolê, faça check-in ou avalie um lugar: tudo aparece aqui." />}
        {items.map((x, i) => (
          <Link key={i} to={x.link} className="flex items-center gap-3 rounded-[18px] border border-line p-3">
            <span className={cx('size-2 shrink-0 rounded-full', x.kind === 'role' ? 'bg-accent' : x.kind === 'review' ? 'bg-sky-300' : 'bg-amber-200')} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px]">{x.place?.name ?? 'Lugar'} <span className="text-mute">· {x.text}</span></p>
              {x.sub && <p className="truncate text-[12px] text-faint">{x.sub}</p>}
            </div>
            <span className="shrink-0 text-[11px] text-faint">{timeAgo(x.at)}</span>
          </Link>
        ))}
      </div>
    </Page>
  )
}
