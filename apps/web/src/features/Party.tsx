import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Check, ClipboardCopy, Image, MapPin, Minus, Plus, Share2, X } from 'lucide-react'
import { Avatar, Button, EmptyState, Page, Skeleton, TopBar, cx } from '../ui/primitives'
import { useToast } from '../ui/Toast'
import { celebrate } from '../ui/Celebrate'
import { StorySheet } from './StorySheet'
import { MoreShare } from '../ui/MoreShare'
import { useProfile } from '../lib/api'
import { track } from '../lib/track'
import { partyUrl, shareLink } from '../lib/share'
import { getParty, removeGuest, rsvpParty, type Party, type RsvpStatus } from '../data/remote'
import type { ConviteCard } from '../lib/storyCard'

const NAME_KEY = 'role.guestName'
const LABEL: Record<RsvpStatus, string> = { vou: 'Vou', talvez: 'Talvez', nao: 'Não vou' }

export const partyCard = (p: Pick<Party, 'id' | 'title' | 'when' | 'where' | 'note' | 'hue'>, author: string, format: 'story' | 'feed' = 'story'): ConviteCard =>
  ({ kind: 'convite', format, title: p.title, when: p.when || undefined, where: p.where || undefined, note: p.note || undefined, author, hue: p.hue, url: partyUrl(p.id) })

/** /k/:id — convite com lista de presença: quem abre confirma (sem precisar de perfil); o dono acompanha e exporta a lista */
export function PartyPage() {
  const { id = '' } = useParams()
  const toast = useToast()
  const qc = useQueryClient()
  const me = useProfile().data
  const q = useQuery({ queryKey: ['party', id], queryFn: () => getParty(id), refetchInterval: 10_000 })
  const p = q.data
  const [name, setName] = useState('')
  const [plus, setPlus] = useState(0)
  const [busy, setBusy] = useState<RsvpStatus | null>(null)
  const [edit, setEdit] = useState(false)
  const [art, setArt] = useState<ConviteCard | null>(null)
  useEffect(() => { track('party_viewed', { id }) }, [id])
  useEffect(() => {
    if (name) return
    let saved = ''
    try { saved = localStorage.getItem(NAME_KEY) ?? '' } catch { /* */ }
    setName(p?.me?.name ?? (saved || me?.name || ''))
    if (p?.me) setPlus(p.me.plus)
  }, [p?.me, me?.name]) // eslint-disable-line react-hooks/exhaustive-deps

  async function answer(status: RsvpStatus) {
    const n = name.trim()
    if (n.length < 2) { toast('Coloca seu nome pra entrar na lista'); return }
    setBusy(status)
    const r = await rsvpParty(id, { name: n, status, plus: status === 'nao' ? 0 : plus })
    setBusy(null)
    track('party_rsvp', { status, plus, ok: !!r })
    if (!r) { toast('Não deu agora, tenta de novo'); return }
    try { localStorage.setItem(NAME_KEY, n) } catch { /* */ }
    qc.setQueryData(['party', id], r)
    setEdit(false)
    if (status === 'vou') celebrate({ kind: 'check', title: 'Tá na lista!', text: `${r.owner.name} já vê sua confirmação` })
  }

  async function copyList(l: Party) {
    const lines = (s: RsvpStatus) => l.guests.filter((g) => g.status === s).map((g, i) => `${i + 1}. ${g.name}${g.plus ? ` +${g.plus}` : ''}`)
    const txt = [`${l.title}${l.when ? ` · ${l.when}` : ''}${l.where ? ` · ${l.where}` : ''}`, '', `✅ Vão (${l.counts.vou})`, ...lines('vou'),
      ...(l.counts.talvez ? ['', `🤔 Talvez (${l.counts.talvez})`, ...lines('talvez')] : []),
      ...(l.counts.nao ? ['', `❌ Não vão (${l.counts.nao})`, ...lines('nao')] : [])].join('\n')
    try { await navigator.clipboard.writeText(txt); toast('Lista copiada') } catch { toast('Não deu pra copiar') }
    track('party_list_copied', { n: l.counts.vou })
  }

  const share = (l: Party) => shareLink({ text: `${l.title}${l.when ? ` · ${l.when}` : ''}: confirma presença aqui 👇`, url: partyUrl(l.id) }, toast)

  if (q.isFetched && !p) return <Page><TopBar title="Convite" /><EmptyState title="Convite não encontrado" text="O link pode estar errado ou o convite foi apagado." /></Page>
  if (!p) return <Page><TopBar title="Convite" /><div className="px-5"><Skeleton className="h-56" /><Skeleton className="mt-4 h-40" /></div></Page>

  const going = p.guests.filter((g) => g.status === 'vou')
  const maybe = p.guests.filter((g) => g.status === 'talvez')
  const nope = p.guests.filter((g) => g.status === 'nao')
  const showForm = !p.mine && (!p.me || edit)

  return (
    <Page>
      <TopBar title={p.mine ? 'Lista de presença' : 'Convite'} right={<button onClick={() => share(p)} aria-label="Compartilhar" className="grid size-9 place-items-center rounded-full bg-white/[0.06]"><Share2 size={16} /></button>} />
      <div className="px-5 pb-14">
        <section className="relative overflow-hidden rounded-[28px] border border-line p-6"
          style={{ background: `radial-gradient(120% 90% at 0% 0%, hsla(${p.hue},90%,58%,0.35), transparent 60%), radial-gradient(90% 80% at 100% 100%, hsla(${(p.hue + 60) % 360},85%,55%,0.28), transparent 60%)` }}>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">Você tá convidado</p>
          <h1 className="mt-3 break-words font-serif text-[44px] leading-[0.95]">{p.title}</h1>
          <div className="mt-4 grid gap-1.5 text-[15px]">
            {p.when && <p className="flex items-center gap-2"><CalendarDays size={16} className="shrink-0 text-accent" />{p.when}</p>}
            {p.where && <p className="flex items-center gap-2"><MapPin size={16} className="shrink-0 text-accent" />{p.where}</p>}
          </div>
          {p.note && <p className="mt-4 font-serif text-[20px] italic leading-snug text-mute">“{p.note}”</p>}
          <p className="mt-5 text-[12px] text-mute">Convite de {p.mine ? 'você' : <Link to={`/u/${p.owner.pid}`} className="text-accent">{p.owner.name}</Link>}</p>
        </section>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          {(['vou', 'talvez', 'nao'] as const).map((s) => (
            <div key={s} className="rounded-[18px] border border-line px-2 py-3">
              <p className={cx('font-serif text-[30px] leading-none', s === 'vou' && 'text-accent')}>{p.counts[s]}</p>
              <p className="mt-1 text-[11px] uppercase tracking-[0.12em] text-mute">{s === 'vou' ? 'vão' : s === 'nao' ? 'não vão' : 'talvez'}</p>
            </div>
          ))}
        </div>

        {!p.mine && p.me && !edit && (
          <div className="mt-4 flex items-center gap-3 rounded-[20px] bg-accent/10 p-4">
            <Check size={18} className="shrink-0 text-accent" />
            <p className="min-w-0 flex-1 text-[14px]"><b>{p.me.name}</b>{p.me.plus ? ` +${p.me.plus}` : ''}: {LABEL[p.me.status].toLowerCase()}</p>
            <button onClick={() => setEdit(true)} className="h-9 shrink-0 rounded-full border border-line px-3.5 text-[13px]">Mudar</button>
          </div>
        )}

        {showForm && (
          <div className="mt-4 rounded-[24px] border border-line p-4">
            <p className="font-serif text-[24px] leading-tight">Vai colar?</p>
            <input value={name} onChange={(e) => setName(e.target.value.slice(0, 40))} placeholder="Seu nome" aria-label="Seu nome" autoComplete="name"
              className="mt-3 h-12 w-full rounded-full border border-line bg-white/[0.03] px-4 text-[15px] outline-none placeholder:text-faint focus:border-accent" />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[14px] text-mute">Leva mais alguém?</span>
              <span className="flex items-center gap-3">
                <button onClick={() => setPlus(Math.max(0, plus - 1))} aria-label="Menos acompanhante" className="grid size-9 place-items-center rounded-full border border-line"><Minus size={14} /></button>
                <span className="w-6 text-center text-[16px] tabular-nums" aria-live="polite">+{plus}</span>
                <button onClick={() => setPlus(Math.min(5, plus + 1))} aria-label="Mais acompanhante" className="grid size-9 place-items-center rounded-full border border-line"><Plus size={14} /></button>
              </span>
            </div>
            <div className="mt-4 grid grid-cols-[1.2fr_1fr_1.2fr] gap-2 [&_button]:whitespace-nowrap [&_button]:px-3">
              <Button size="lg" disabled={!!busy} onClick={() => answer('vou')}>{busy === 'vou' ? '…' : 'Vou'}</Button>
              <Button size="lg" variant="soft" disabled={!!busy} onClick={() => answer('talvez')}>{busy === 'talvez' ? '…' : 'Talvez'}</Button>
              <Button size="lg" variant="soft" disabled={!!busy} onClick={() => answer('nao')}>{busy === 'nao' ? '…' : 'Não vou'}</Button>
            </div>
            <p className="mt-3 text-center text-[11px] text-faint">Seu nome aparece pra quem abrir o convite. Não precisa de conta.</p>
          </div>
        )}

        {p.mine && (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button variant="soft" icon={<ClipboardCopy size={16} />} onClick={() => copyList(p)}>Copiar lista</Button>
            <Button variant="soft" icon={<Image size={16} />} onClick={() => setArt(partyCard(p, me?.name.split(' ')[0] ?? ''))}>Arte de novo</Button>
          </div>
        )}

        <GuestGroup title="Vão" list={going} mine={p.mine} onRemove={async (k) => { const r = await removeGuest(id, k); if (r) qc.setQueryData(['party', id], r) }} empty={p.mine ? 'Ninguém confirmou ainda. Manda o link ou posta a arte.' : 'Seja o primeiro a confirmar.'} />
        {maybe.length > 0 && <GuestGroup title="Talvez" list={maybe} mine={p.mine} onRemove={async (k) => { const r = await removeGuest(id, k); if (r) qc.setQueryData(['party', id], r) }} />}
        {p.mine && nope.length > 0 && <GuestGroup title="Não vão" list={nope} mine onRemove={async (k) => { const r = await removeGuest(id, k); if (r) qc.setQueryData(['party', id], r) }} />}

        <MoreShare text={`${p.title}${p.when ? ` · ${p.when}` : ''}: confirma presença aqui 👇`} url={partyUrl(p.id)} context="party" className="mt-6 flex items-center justify-center gap-2" />
        {!me?.onboarded && !p.mine && <p className="mt-8 text-center text-[13px] text-mute">Organiza rolê também? <Link to="/" className="text-accent">Conheça o rolê.</Link></p>}
      </div>
      <StorySheet open={!!art} onClose={() => setArt(null)} card={art} link={partyUrl(p.id)} context="party_art" />
    </Page>
  )
}

function GuestGroup({ title, list, mine, onRemove, empty }: { title: string; list: Party['guests']; mine: boolean; onRemove: (key: string) => void; empty?: string }) {
  const total = list.reduce((a, g) => a + 1 + g.plus, 0)
  return (
    <section className="mt-6">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">{title} · {total}</p>
      {list.length === 0 && empty && <p className="mt-2 text-[14px] text-faint">{empty}</p>}
      <ul className="mt-2 grid gap-1.5">
        {list.map((g, i) => (
          <li key={`${g.name}-${g.at}-${i}`} className="flex items-center gap-3 rounded-[16px] border border-line px-3 py-2.5">
            <Avatar name={g.name} hue={(g.name.charCodeAt(0) * 37) % 360} size={30} />
            <span className="min-w-0 flex-1 truncate text-[15px]">{g.name}{g.me && <span className="text-mute"> (você)</span>}</span>
            {g.plus > 0 && <span className="shrink-0 rounded-full bg-white/[0.06] px-2 py-0.5 text-[12px] text-mute">+{g.plus}</span>}
            {mine && g.key && <button onClick={() => onRemove(g.key!)} aria-label={`Tirar ${g.name}`} className="grid size-8 shrink-0 place-items-center text-mute"><X size={15} /></button>}
          </li>
        ))}
      </ul>
    </section>
  )
}
