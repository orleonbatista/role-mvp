import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, MessageSquarePlus, RotateCcw, Sparkles, Wand2 } from 'lucide-react'
import { Sheet } from '../ui/Sheet'
import { Button, Cover, cx } from '../ui/primitives'
import { placeIcon } from '../ui/placeIcon'
import { useToast } from '../ui/Toast'
import { celebrate } from '../ui/Celebrate'
import { ease } from '../ui/motion'
import { priceLabel } from '../lib/labels'
import { kmTo } from '../lib/hours'
import { useProfile } from '../lib/api'
import { track } from '../lib/track'
import { editOption, sendReprompt, syncRequest } from '../data/remote'
import { placeById, isCurated } from '../data/seeds/places'
import type { Ranked, RequestDetail } from '../lib/types'
import { WHY_TEXT, type GoogleWhy } from '../lib/gwhy'

/* "Pedir outra coisa": quem está votando pede um ajuste ("mais barato", "com área externa"), a IA busca de novo a
   partir do pedido original (mantém bairro, grupo e dia), a pessoa escolhe 1 ou 2 e eles entram na votação com o
   rastro de quem pediu o quê. Votos que já existem ficam; votação cheia só troca opção da IA sem voto. */

const CHIPS = ['mais barato', 'mais perto', 'outro estilo', 'com área externa', 'aberto até mais tarde', 'dá pra reservar']
const hueOf = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)

export function RepromptCard({ d, voter, onAdded }: { d: RequestDetail; voter: string; onAdded: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const x = d.extra
  if (d.request.status === 'decidido' || !x?.online || x.repromptOff || x.canVote === false) return null
  const mineCount = x.reprompts.filter((r) => r.mine).length
  const spent = d.request.authorId !== 'me' && mineCount >= 3
  return (
    <>
      <button onClick={() => { setOpen(true); track('reprompt_open', { n: x.reprompts.length }) }} disabled={spent || x.reprompts.length >= 10}
        className="flex items-center gap-3 rounded-[20px] border border-dashed border-accent/40 bg-accent/[0.04] px-4 py-3 text-left transition-colors hover:border-accent/70 disabled:opacity-50">
        <Wand2 size={18} className="shrink-0 text-accent" />
        <span className="flex-1">
          <span className="block text-[14px]">Pede outra coisa pra IA</span>
          <span className="block text-[12px] text-mute">{spent ? 'Você já fez 3 pedidos nesta votação' : 'Ex.: “mais barato”, “com área externa”: entram novas opções'}</span>
        </span>
      </button>
      <RepromptSheet d={d} voter={voter} open={open} onClose={() => setOpen(false)} onAdded={onAdded} />
    </>
  )
}

function RepromptSheet({ d, voter, open, onClose, onAdded }: { d: RequestDetail; voter: string; open: boolean; onClose: () => void; onAdded: (ids: string[]) => void }) {
  const me = useProfile().data
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<'search' | 'send' | null>(null)
  const [res, setRes] = useState<{ results: Ranked[]; degraded?: boolean; why?: GoogleWhy | null } | null>(null)
  const [pick, setPick] = useState<string[]>([])
  const who = (voter.trim() || name.trim() || me?.name.split(' ')[0] || '').slice(0, 40)
  const reset = () => { setRes(null); setPick([]) }

  async function search(t = text) {
    const adj = t.trim()
    if (adj.length < 3) return
    setText(adj); setBusy('search'); reset()
    try {
      const r = await fetch('/api/reprompt-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: d.request.id, text: adj }) })
      const j = (await r.json()) as { results: Ranked[]; degraded?: boolean; why?: GoogleWhy | null }
      setRes(j); setPick(j.results[0] ? [j.results[0].place.id] : [])
      track('reprompt_results', { n: j.results.length, degraded: !!j.degraded })
    } catch { setRes({ results: [] }) }
    setBusy(null)
  }

  async function send() {
    if (!who) { toast('Coloca seu nome pra turma saber quem pediu'); return }
    const places = pick.map((id) => res?.results.find((r) => r.place.id === id)?.place).filter((p): p is NonNullable<typeof p> => !!p)
    setBusy('send')
    const r = await sendReprompt(d.request.id, { text, by: who, hue: me?.hue ?? hueOf(who), places })
    setBusy(null)
    track('reprompt_sent', { ok: !!r, added: r?.added.length ?? 0, full: r?.full.length ?? 0 })
    if (!r) { toast('Não deu agora. Pode ser que a votação tenha fechado ou que você já fez 3 pedidos.'); return }
    try { localStorage.setItem('role.voter', who) } catch { /* */ }
    await syncRequest(d.request.id).catch(() => false)
    await qc.invalidateQueries({ queryKey: ['request', d.request.id] })
    onClose(); setText(''); reset()
    if (r.added.length) { onAdded(r.added); celebrate({ kind: 'check', title: r.added.length > 1 ? 'Entraram na votação' : 'Entrou na votação', text: 'A turma foi avisada. Agora é votar!' }) }
    if (r.full.length) toast(d.request.authorId === 'me' ? 'A votação está cheia e todas têm voto: tire uma opção em “Montar a votação”.' : `A votação está cheia. ${d.author.name.split(' ')[0]} foi avisada pra trocar.`)
  }

  const results = res?.results ?? []
  // por que ficou sem Google (resposta antiga sem "why" cai no aviso genérico de recusa do Google)
  const why: GoogleWhy | null = res?.why ?? (res?.degraded ? 'google' : null)
  return (
    <Sheet open={open} onClose={onClose}>
      <p className="font-serif text-[28px] leading-tight">Pedir outra coisa</p>
      <p className="mt-1 text-[13px] text-mute">A IA busca de novo a partir do pedido original e traz opções que ainda não estão na votação.</p>
      <p className="mt-3 rounded-[16px] bg-white/[0.04] p-3 text-[13px] text-ink/80">Pedido: “{d.request.text}”</p>

      {!res && (
        <>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {CHIPS.map((c) => (
              <button key={c} onClick={() => { setText(c); void search(c) }} disabled={!!busy}
                className={cx('h-9 rounded-full border px-3.5 text-[13px]', text === c ? 'border-accent bg-accent/10 text-accent' : 'border-line text-ink/85')}>{c}</button>
            ))}
          </div>
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void search() }}>
            <input value={text} onChange={(e) => setText(e.target.value.slice(0, 120))} placeholder="Ou escreve: “japonês”, “com música ao vivo”…" aria-label="O que você quer mudar"
              className="h-12 min-w-0 flex-1 rounded-full border border-line bg-white/[0.03] px-4 text-[14px] outline-none placeholder:text-faint focus:border-accent" />
            <Button size="lg" disabled={text.trim().length < 3 || !!busy} icon={<Sparkles size={15} />}>{busy === 'search' ? '…' : 'Buscar'}</Button>
          </form>
          {busy === 'search' && <p className="mt-4 text-center text-[13px] text-mute">A IA está procurando “{text}”…</p>}
        </>
      )}

      {res && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease }} className="mt-4">
          <p className="text-[13px] text-mute">
            {results.length ? <>Pra “{text}”, a IA achou {results.length === 1 ? 'esta' : 'estas'}. Escolhe até 2:</> : why
              ? `${WHY_TEXT[why].cause}, e nenhum lugar curado bate com o ajuste. ${WHY_TEXT[why].when}`
              : 'Nada novo com esse ajuste perto do que foi pedido. Tenta outro.'}
          </p>
          {why && results.length > 0 && <p className="mt-1 text-[12px] text-amber-300/90">Só olhei os lugares curados. {WHY_TEXT[why].cause}. {WHY_TEXT[why].when}</p>}
          <ul className="mt-3 grid gap-2">
            <AnimatePresence initial={false}>
              {results.map((r) => {
                const p = r.place, on = pick.includes(p.id)
                const km = kmTo(me, p)
                return (
                  <motion.li key={p.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                    <button onClick={() => setPick(on ? pick.filter((x) => x !== p.id) : [...pick, p.id].slice(-2))} aria-pressed={on}
                      className={cx('flex w-full items-center gap-3 rounded-[18px] border p-2.5 text-left', on ? 'border-accent bg-accent/[0.07]' : 'border-line')}>
                      <Cover hue={p.hue} icon={placeIcon(p)} iconSize={18} className="size-12 shrink-0" rounded="rounded-[12px]" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px]">{p.name}</span>
                        <span className="block truncate text-[12px] text-mute">{[p.hood, priceLabel(p.price), km != null ? `~${km < 10 ? km.toFixed(1).replace('.', ',') : Math.round(km)} km` : '', isCurated(p) ? 'curado' : 'Google'].filter(Boolean).join(' · ')}</span>
                        {(r.aiNote || r.reasons[0]) && <span className="mt-0.5 line-clamp-2 block text-[12px] text-accent/90">{r.aiNote ?? r.reasons[0]}</span>}
                      </span>
                      <span className={cx('grid size-7 shrink-0 place-items-center rounded-full border', on ? 'border-accent bg-accent text-accent-ink' : 'border-line')}>{on && <Check size={14} />}</span>
                    </button>
                  </motion.li>
                )
              })}
            </AnimatePresence>
          </ul>
          {!voter.trim() && !me?.onboarded && (
            <input value={name} onChange={(e) => setName(e.target.value.slice(0, 40))} placeholder="Seu nome" aria-label="Seu nome"
              className="mt-3 h-11 w-full rounded-full border border-line bg-white/[0.03] px-4 text-[14px] outline-none focus:border-accent" />
          )}
          <div className="mt-4 grid gap-2">
            {results.length > 0 && <Button size="lg" disabled={!pick.length || busy === 'send'} onClick={send}>{busy === 'send' ? 'Pondo…' : `Pôr na votação${pick.length > 1 ? ' (2)' : ''}`}</Button>}
            <Button size="lg" variant="soft" icon={<RotateCcw size={15} />} onClick={() => { reset(); setText('') }}>Tentar outro ajuste</Button>
          </div>
          <p className="mt-2 text-center text-[11px] text-faint">Quem já votou continua com o voto. A turma vê quem pediu o quê.</p>
        </motion.div>
      )}
    </Sheet>
  )
}

/** "O que a turma pediu": rastro dos ajustes; a autora põe na votação o que ficou de fora por votação cheia */
export function RepromptHistory({ d }: { d: RequestDetail }) {
  const qc = useQueryClient()
  const toast = useToast()
  const reps = d.extra?.reprompts ?? []
  if (!reps.length) return null
  const author = d.request.authorId === 'me'
  const inVote = new Set(d.options.map((o) => o.id))
  async function put(id: string) {
    const p = placeById.get(id)
    if (!p) return
    const ok = await editOption(d.request.id, 'add', p)
    track('reprompt_author_add', { ok })
    if (!ok) { toast('A votação ainda tem 6 opções: tire uma em “Montar a votação”.'); return }
    await qc.invalidateQueries({ queryKey: ['request', d.request.id] })
  }
  return (
    <section className="mx-5 mt-5">
      <p className="mb-2 flex items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-mute"><MessageSquarePlus size={13} /> O que a turma pediu</p>
      <ul className="grid gap-1.5">
        {reps.slice(-5).map((r) => (
          <li key={`${r.pid}-${r.at}`} className="rounded-[16px] bg-white/[0.04] px-3 py-2 text-[13px]">
            <span className="text-accent">“{r.text}”</span> <span className="text-mute">· {r.mine ? 'você' : r.by}</span>
            {r.added.length > 0 && <span className="block text-[12px] text-mute">Entrou: {r.added.map((id) => placeById.get(id)?.name ?? 'lugar').join(', ')}</span>}
            {r.full.filter((id) => !inVote.has(id)).map((id) => (
              <span key={id} className="mt-1 flex items-center gap-2 text-[12px] text-amber-200/90">
                <span className="min-w-0 flex-1 truncate">Ficou de fora (votação cheia): {placeById.get(id)?.name ?? 'lugar'}</span>
                {author && <button onClick={() => put(id)} className="h-8 shrink-0 rounded-full bg-accent/15 px-3 text-accent">Pôr na votação</button>}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  )
}
