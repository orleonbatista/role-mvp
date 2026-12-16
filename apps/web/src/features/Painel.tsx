import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Maximize2, Minimize2, RefreshCw } from 'lucide-react'
import { painel, type PainelData, type PainelKpis } from '../data/remote'
import { useSync } from '../lib/api'
import { Chip, Page, SectionTitle, Skeleton, TopBar, cx } from '../ui/primitives'

/* Painel de produto (ADR 41): período, comparação com o período anterior, atualização automática e modo TV (?tv=1).
   Os números vêm do /api/painel (agregados por dia do Brasil); nada aqui guarda dado de pessoa. */

const DAY = 86_400_000
const brToday = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10)
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const RE_DAY = /^\d{4}-\d{2}-\d{2}$/

type Preset = 'hoje' | '7d' | '30d' | 'mes' | 'ano' | 'intervalo'
const PRESETS: [Preset, string][] = [['hoje', 'Hoje'], ['7d', '7 dias'], ['30d', '30 dias'], ['mes', 'Este mês'], ['ano', 'Este ano'], ['intervalo', 'Intervalo']]
const REFRESH = [0, 1, 5, 15]

function rangeOf(p: Preset, from: string | null, to: string | null): [string, string] {
  const t = brToday()
  if (p === 'hoje') return [t, t]
  if (p === '7d') return [shift(t, -6), t]
  if (p === 'mes') return [`${t.slice(0, 8)}01`, t]
  if (p === 'ano') return [`${t.slice(0, 5)}01-01`, t]
  if (p === 'intervalo' && from && to && RE_DAY.test(from) && RE_DAY.test(to)) return from <= to ? [from, to] : [to, from]
  return [shift(t, -29), t]
}

const nf = new Intl.NumberFormat('pt-BR')
const fmt = (v: number | null | undefined, unit?: string) => (v == null ? '—' : unit === 'ms' ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : nf.format(v))
const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`

const KPIS: { key: keyof PainelKpis; label: string; lowerIsBetter?: boolean; unit?: string }[] = [
  { key: 'ativos', label: 'Pessoas ativas' },
  { key: 'novos', label: 'Aparelhos novos' },
  { key: 'pedidos', label: 'Pedidos criados' },
  { key: 'votos', label: 'Votos' },
  { key: 'fechados', label: 'Rolês fechados' },
  { key: 'avaliacoes', label: 'Avaliações' },
  { key: 'nota', label: 'Nota do feedback' },
  { key: 'erros', label: 'Erros no app', lowerIsBetter: true },
  { key: 'lcp', label: 'Carregamento (p75)', lowerIsBetter: true, unit: 'ms' },
]

const LINES: { key: string; label: string; hour?: string }[] = [
  { key: 'dau', label: 'Ativos', hour: 'app_open' },
  { key: 'req', label: 'Pedidos', hour: 'request_created' },
  { key: 'votes', label: 'Votos', hour: 'vote_cast' },
  { key: 'decided', label: 'Fechados', hour: 'decided' },
  { key: 'client_error', label: 'Erros' },
]

export function PainelPage() {
  const [sp, setSp] = useSearchParams()
  const sync = useSync().data
  const preset = (PRESETS.find(([k]) => k === sp.get('p'))?.[0] ?? '30d') as Preset
  const [from, to] = rangeOf(preset, sp.get('from'), sp.get('to'))
  const tv = sp.get('tv') === '1'
  const compare = sp.get('cmp') !== '0'
  const refresh = REFRESH.includes(Number(sp.get('r'))) ? Number(sp.get('r')) : tv ? 5 : 0
  const set = (patch: Record<string, string | null>) => setSp((cur) => {
    const n = new URLSearchParams(cur)
    for (const [k, v] of Object.entries(patch)) if (v == null) n.delete(k); else n.set(k, v)
    return n
  }, { replace: true })

  const q = useQuery({
    queryKey: ['painel', from, to],
    queryFn: () => painel(from, to),
    enabled: !!sync?.admin,
    refetchInterval: refresh ? refresh * 60_000 : false,
    refetchIntervalInBackground: tv,
    placeholderData: keepPreviousData,
  })
  const d = q.data

  if (sync && !sync.admin) return (
    <Page>
      <TopBar title="Painel" />
      <div className="px-5">
        <p className="font-serif text-[32px] leading-tight">Só pra admins<span className="text-accent">.</span></p>
        <p className="mt-3 text-[14px] text-mute">Entre com a conta Google de admin neste aparelho (Perfil → Conta e dados).</p>
      </div>
    </Page>
  )

  const controls = (
    <div className="grid gap-3">
      <div className="no-scrollbar flex gap-2 overflow-x-auto px-5">
        {PRESETS.map(([k, label]) => (
          <Chip key={k} active={preset === k} onClick={() => set({ p: k, ...(k === 'intervalo' ? { from, to } : { from: null, to: null }) })}>{label}</Chip>
        ))}
      </div>
      {preset === 'intervalo' && (
        <div className="flex items-center gap-2 px-5 text-[13px]">
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && set({ from: e.target.value })} className="h-9 flex-1 rounded-full bg-white/[0.06] px-3 text-ink [color-scheme:dark]" aria-label="Início" />
          <span className="text-faint">até</span>
          <input type="date" value={to} min={from} max={brToday()} onChange={(e) => e.target.value && set({ to: e.target.value })} className="h-9 flex-1 rounded-full bg-white/[0.06] px-3 text-ink [color-scheme:dark]" aria-label="Fim" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 px-5 text-[13px] text-mute">
        <Chip active={compare} onClick={() => set({ cmp: compare ? '0' : null })}>Comparar</Chip>
        <label className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/[0.06] px-3">
          <RefreshCw size={13} className={cx(q.isFetching && 'animate-spin')} />
          <select value={refresh} onChange={(e) => set({ r: e.target.value === '0' ? null : e.target.value })} className="bg-transparent text-ink outline-none" aria-label="Atualizar sozinho">
            {REFRESH.map((m) => <option key={m} value={m} className="bg-surface">{m ? `a cada ${m} min` : 'sem atualizar'}</option>)}
          </select>
        </label>
      </div>
    </div>
  )

  if (tv) return createPortal(<TvView d={d} compare={compare} onExit={() => set({ tv: null })} loading={!d} />, document.body)

  return (
    <Page>
      <TopBar title="Painel de produto" right={
        <button onClick={() => set({ tv: '1' })} className="grid size-9 place-items-center rounded-full bg-white/[0.06] text-ink" aria-label="Modo TV"><Maximize2 size={15} /></button>
      } />
      {controls}
      {!d ? (
        <div className="mt-5 grid gap-3 px-5">{q.isFetched ? <p className="text-sm text-mute">Não deu pra carregar o painel agora. O servidor está no ar?</p> : <><Skeleton className="h-40" /><Skeleton className="h-60" /></>}</div>
      ) : (
        <div className={cx('transition-opacity', q.isPlaceholderData && 'opacity-60')}>
          <Kpis d={d} compare={compare} className="mt-5 grid-cols-2 px-5" />
          <section className="mt-7"><SectionTitle>Ao longo do período</SectionTitle><Trend d={d} compare={compare} className="px-5" /></section>
          <section className="mt-7"><SectionTitle>Funil (pessoas no período)</SectionTitle><Funnel d={d} className="px-5" /></section>
          <section className="mt-7"><SectionTitle>Metas</SectionTitle><Metas d={d} className="px-5" /></section>
          <section className="mt-7"><SectionTitle>Retenção semanal</SectionTitle><Retention d={d} className="px-5" /></section>
          <section className="mt-7"><SectionTitle>De onde vêm</SectionTitle><Origem d={d} className="px-5" /></section>
          <section className="mt-7"><SectionTitle>Google e curadoria</SectionTitle><Google d={d} className="px-5" /></section>
          <Footer d={d} className="mt-6 px-5" />
        </div>
      )}
    </Page>
  )
}

/* ---------- blocos ---------- */

function delta(cur: number | null, prev: number | null) {
  if (cur == null || prev == null || prev === 0) return null
  return Math.round(((cur - prev) / prev) * 100)
}

function Kpis({ d, compare, className, big }: { d: PainelData; compare: boolean; className?: string; big?: boolean }) {
  return (
    <div className={cx('grid gap-2', className)}>
      {KPIS.map((k) => {
        const v = d.kpis[k.key], dv = compare ? delta(v, d.kpisPrev[k.key]) : null
        const good = dv == null || dv === 0 ? null : (dv > 0) !== !!k.lowerIsBetter
        return (
          <div key={k.key} className={cx('rounded-2xl bg-surface', big ? 'p-[0.9vw]' : 'p-3')}>
            <div className={cx('text-mute', big ? 'text-[0.95vw]' : 'text-[12px]')}>{k.label}</div>
            <div className={cx('font-medium tracking-tight', big ? 'text-[2.6vw] leading-tight' : 'mt-1 text-[24px]')}>{fmt(v, k.unit)}</div>
            {compare && <div className={cx(big ? 'text-[0.9vw]' : 'text-[11px]', good == null ? 'text-faint' : good ? 'text-accent' : 'text-[#ff7a7a]')}>
              {dv == null ? `antes: ${fmt(d.kpisPrev[k.key], k.unit)}` : `${dv > 0 ? '+' : ''}${dv}% vs anterior`}
            </div>}
          </div>
        )
      })}
    </div>
  )
}

function Trend({ d, compare, className, big }: { d: PainelData; compare: boolean; className?: string; big?: boolean }) {
  const [metric, setMetric] = useState('dau')
  const line = LINES.find((l) => l.key === metric) ?? LINES[0]
  const hourly = !!d.horas && !!line.hour
  const values = hourly ? d.horas![line.hour!] : d.series[metric] ?? []
  const prev = !hourly && compare ? d.seriesPrev[metric] : undefined
  const labels = hourly ? values.map((_, i) => `${i}h`) : d.days.map(dm)
  return (
    <div className={className}>
      <div className="no-scrollbar mb-3 flex gap-2 overflow-x-auto">
        {LINES.filter((l) => !hourly || l.hour).map((l) => <Chip key={l.key} active={metric === l.key} onClick={() => setMetric(l.key)} className={cx(big && 'h-[2.2vw] text-[0.95vw]')}>{l.label}</Chip>)}
      </div>
      {values.length <= 1 ? <p className="text-sm text-mute">Um dia só: escolha um período maior para ver a linha.</p>
        : values.length > 60 ? <Bars values={values} labels={labels} /> : <Line values={values} prev={prev} labels={labels} />}
    </div>
  )
}

function Line({ values, prev, labels }: { values: number[]; prev?: number[]; labels: string[] }) {
  const W = 320, H = 130, P = 6
  const max = Math.max(1, ...values, ...(prev ?? []))
  const x = (i: number) => P + (i / Math.max(1, values.length - 1)) * (W - 2 * P)
  const y = (v: number) => H - 18 - (v / max) * (H - 30)
  const path = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Série no período">
      <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke="rgb(255 255 255 / 0.08)" />
      <text x={P} y={10} fontSize="9" fill="#8b8b94">máx. {nf.format(max)}</text>
      {prev && prev.length === values.length && <path d={path(prev)} fill="none" stroke="rgb(255 255 255 / 0.3)" strokeDasharray="3 3" strokeWidth="1.2" />}
      <path d={`${path(values)} L${x(values.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill="rgb(198 255 61 / 0.12)" />
      <path d={path(values)} fill="none" stroke="#c6ff3d" strokeWidth="1.8" strokeLinejoin="round" />
      <text x={P} y={H - 4} fontSize="9" fill="#8b8b94">{labels[0]}</text>
      <text x={W - P} y={H - 4} fontSize="9" fill="#8b8b94" textAnchor="end">{labels[labels.length - 1]}</text>
    </svg>
  )
}

function Bars({ values, labels }: { values: number[]; labels: string[] }) {
  const W = 320, H = 130, P = 6
  const max = Math.max(1, ...values), bw = (W - 2 * P) / values.length
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Barras no período">
      <text x={P} y={10} fontSize="9" fill="#8b8b94">máx. {nf.format(max)}</text>
      {values.map((v, i) => { const h = (v / max) * (H - 30); return <rect key={i} x={P + i * bw} y={H - 18 - h} width={Math.max(0.6, bw - 0.6)} height={h} fill="#c6ff3d" opacity={0.85} /> })}
      <text x={P} y={H - 4} fontSize="9" fill="#8b8b94">{labels[0]}</text>
      <text x={W - P} y={H - 4} fontSize="9" fill="#8b8b94" textAnchor="end">{labels[labels.length - 1]}</text>
    </svg>
  )
}

function Funnel({ d, className, big }: { d: PainelData; className?: string; big?: boolean }) {
  const top = Math.max(1, ...d.funil.map((f) => f.n))
  return (
    <div className={cx('grid gap-2', className)}>
      {d.funil.map((f, i) => {
        const prev = i ? d.funil[i - 1].n : 0
        const conv = i && prev ? Math.round((f.n / prev) * 100) : null
        return (
          <div key={f.name}>
            <div className={cx('mb-1 flex justify-between', big ? 'text-[1vw]' : 'text-[13px]')}>
              <span>{f.label}</span>
              <span className="text-mute">{nf.format(f.n)}{conv != null && <span className="ml-2 text-faint">{conv}%</span>}</span>
            </div>
            <div className={cx('overflow-hidden rounded-full bg-white/[0.06]', big ? 'h-[0.6vw]' : 'h-2')}>
              <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${(f.n / top) * 100}%` }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Metas({ d, className, big }: { d: PainelData; className?: string; big?: boolean }) {
  const show = (v: number | null, unit: string) => (v == null ? '—' : unit === '%' ? `${Math.round(v * 100)}%` : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))
  return (
    <div className={cx('grid gap-1.5', className)}>
      {d.metas.map((m) => {
        const hit = m.value == null ? null : m.value >= m.target
        return (
          <div key={m.key} className={cx('flex items-center justify-between gap-3 rounded-xl bg-surface', big ? 'px-[0.8vw] py-[0.5vw] text-[1vw]' : 'px-3 py-2 text-[13px]')}>
            <span className="min-w-0 flex-1">{m.label}</span>
            <span className={cx('tabular-nums', hit == null ? 'text-faint' : hit ? 'text-accent' : 'text-[#ffb35c]')}>{show(m.value, m.unit)}</span>
            <span className="w-14 text-right text-faint">meta {show(m.target, m.unit)}</span>
          </div>
        )
      })}
    </div>
  )
}

function Retention({ d, className, big }: { d: PainelData; className?: string; big?: boolean }) {
  if (!d.retencao.length) return <p className={cx('text-sm text-mute', className)}>Ainda sem gente nova nas últimas 8 semanas.</p>
  return (
    <div className={cx(big ? 'text-[0.95vw]' : 'text-[12px]', className)}>
      <div className="grid grid-cols-[4.5rem_2.5rem_repeat(4,1fr)] gap-1 text-faint">
        <span>semana</span><span>novos</span>{[1, 2, 3, 4].map((k) => <span key={k} className="text-center">+{k}</span>)}
      </div>
      {d.retencao.map((r) => (
        <div key={r.semana} className="mt-1 grid grid-cols-[4.5rem_2.5rem_repeat(4,1fr)] items-center gap-1">
          <span className="text-mute">{dm(r.semana)}</span>
          <span className="tabular-nums">{r.n}</span>
          {r.voltou.map((p, i) => (
            <span key={i} className="rounded-md py-1 text-center tabular-nums" style={{ background: p == null ? 'transparent' : `rgb(198 255 61 / ${0.06 + (p / 100) * 0.6})`, color: p != null && p > 55 ? '#0b0d05' : undefined }}>
              {p == null ? '' : `${p}%`}
            </span>
          ))}
        </div>
      ))}
    </div>
  )
}

function Origem({ d, className }: { d: PainelData; className?: string }) {
  if (!d.origem.length) return <p className={cx('text-sm text-mute', className)}>Sem dados de origem no período.</p>
  return (
    <div className={cx('text-[12px]', className)}>
      <div className="grid grid-cols-[1fr_repeat(4,3rem)] gap-1 text-faint"><span>origem</span><span className="text-right">abriu</span><span className="text-right">cadastro</span><span className="text-right">pedido</span><span className="text-right">voto</span></div>
      {d.origem.map((o) => (
        <div key={o.src} className="mt-1 grid grid-cols-[1fr_repeat(4,3rem)] gap-1 tabular-nums">
          <span className="truncate text-mute">{o.src}</span>
          {[o.app_open, o.onboarding_done, o.request_created, o.vote_cast].map((n, i) => <span key={i} className="text-right">{nf.format(n)}</span>)}
        </div>
      ))}
      <p className="mt-2 text-[11px] text-faint">Pessoas distintas por dia, somadas no período.</p>
    </div>
  )
}

function Google({ d, className, big }: { d: PainelData; className?: string; big?: boolean }) {
  const skus = Object.entries(d.google.uso.skus)
  return (
    <div className={cx('grid gap-2', big ? 'text-[0.95vw]' : 'text-[12px]', className)}>
      {skus.map(([sku, u]) => (
        <div key={sku}>
          <div className="mb-1 flex justify-between"><span className="text-mute">{sku}</span><span className="tabular-nums">{nf.format(u.used)} / {nf.format(u.cap)} no mês</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div className={cx('h-full rounded-full', u.used / Math.max(1, u.cap) > 0.8 ? 'bg-[#ffb35c]' : 'bg-accent')} style={{ width: `${Math.min(100, (u.used / Math.max(1, u.cap)) * 100)}%` }} />
          </div>
        </div>
      ))}
      <p className="text-mute">Curadoria no período: {nf.format(d.curadoria.curados)} pedidos com lugar curado, {nf.format(d.curadoria.semCuradoria)} sem, {nf.format(d.curadoria.lugaresDaComunidade)} lugares da comunidade.</p>
    </div>
  )
}

function Footer({ d, className }: { d: PainelData; className?: string }) {
  return (
    <div className={cx('grid gap-1 text-[11px] text-faint', className)}>
      <span>{dm(d.from)} a {dm(d.to)}, comparado com {dm(d.prev.from)} a {dm(d.prev.to)}. Atualizado às {new Date(d.geradoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</span>
      {d.aproximado && <span>O período passa de 180 dias: pessoas ativas, funil e metas contam só os últimos 180 dias.</span>}
    </div>
  )
}

/* ---------- modo TV: tela inteira, 16:9, fontes em vw, tela sempre acesa ---------- */

function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    const get = () => { navigator.wakeLock.request('screen').then((l) => { lock = l }).catch(() => {}) }
    const vis = () => { if (document.visibilityState === 'visible') get() }
    get()
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); void lock?.release().catch(() => {}) }
  }, [on])
}

function TvView({ d, compare, onExit, loading }: { d?: PainelData | null; compare: boolean; onExit: () => void; loading: boolean }) {
  useWakeLock(true)
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setClock(new Date()), 30_000); return () => clearInterval(t) }, [])
  const title = useMemo(() => (d ? `${dm(d.from)} a ${dm(d.to)}` : ''), [d])
  return (
    <div className="fixed inset-0 z-[200] overflow-hidden bg-bg text-ink" style={{ fontFamily: 'var(--font-sans)' }}>
      <div className="flex h-full flex-col gap-[1.2vw] p-[1.6vw]">
        <header className="flex items-baseline justify-between">
          <div className="font-serif text-[2.4vw] leading-none">rolê<span className="text-accent">.</span> <span className="font-sans text-[1.1vw] text-mute">painel · {title}</span></div>
          <div className="flex items-center gap-[1vw] text-[1.1vw] text-mute">
            <span className="tabular-nums">{clock.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
            <button onClick={onExit} className="grid size-[2.4vw] min-h-9 min-w-9 place-items-center rounded-full bg-white/[0.06] text-ink" aria-label="Sair do modo TV"><Minimize2 size={16} /></button>
          </div>
        </header>
        {loading || !d ? <div className="grid flex-1 place-items-center text-[1.4vw] text-mute">Carregando…</div> : (
          <>
            <Kpis d={d} compare={compare} big className="grid-cols-9" />
            <div className="grid min-h-0 flex-1 grid-cols-[1.4fr_1fr_1fr] gap-[1.2vw]">
              <Tile title="Ao longo do período"><Trend d={d} compare={compare} big /></Tile>
              <Tile title="Funil"><Funnel d={d} big /></Tile>
              <Tile title="Metas"><Metas d={d} big /></Tile>
            </div>
            <div className="grid min-h-0 grid-cols-[1.4fr_2fr] gap-[1.2vw]">
              <Tile title="Retenção semanal"><Retention d={d} big /></Tile>
              <Tile title="Google"><Google d={d} big /></Tile>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Tile({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-h-0 overflow-hidden rounded-[1.2vw] bg-surface p-[1vw]">
      <h2 className="mb-[0.6vw] text-[0.9vw] font-medium uppercase tracking-[0.14em] text-mute">{title}</h2>
      {children}
    </section>
  )
}
