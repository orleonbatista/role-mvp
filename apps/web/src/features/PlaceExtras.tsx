import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { BookOpenText, CalendarHeart, MapPinCheck, MessageCircle, Phone, Quote, Search } from 'lucide-react'
import type { Place } from '../lib/types'
import { myCurator, placeCheckins, placeMenu, placeVoices, pushCheckin, pushVoice, pushWeekly, uploadMenu, weekly } from '../data/remote'
import { liveInfo } from '../lib/gplaceLive'
import { useSync } from '../lib/api'
import { track } from '../lib/track'
import { Button, cx } from '../ui/primitives'
import { Sheet } from '../ui/Sheet'
import { useToast } from '../ui/Toast'
import { shrink } from './GroupPanel'

/* Backlog dez/2026 na ficha do lugar: voz do curador (N16), check-in (N5), cardápio (N14),
   "rolês da semana" (N1, curador escolhe daqui) e reservar com um toque (N7). */

/** quem pode escrever a voz e escolher os rolês da semana: curador/admin ou curador da comunidade nível 3+ */
export function useCanCurate() {
  const sync = useSync().data
  const cur = useQuery({ queryKey: ['curator-me'], queryFn: myCurator, staleTime: 10 * 60_000, enabled: !!sync?.online && !sync?.curator })
  return !!sync?.curator || (cur.data?.level.n ?? 0) >= 3
}

/** N16: "por que ir" na voz de quem curou, com nome */
export function VoicesBlock({ place }: { place: Place }) {
  const qc = useQueryClient()
  const toast = useToast()
  const can = useCanCurate()
  const q = useQuery({ queryKey: ['voices-place', place.id], queryFn: () => placeVoices(place.id), staleTime: 60_000 })
  const [open, setOpen] = useState(false)
  const mine = q.data?.find((v) => v.mine)
  const [text, setText] = useState('')
  const list = q.data ?? []
  if (!list.length && !can) return null
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 text-[13px] uppercase tracking-[0.14em] text-mute"><Quote size={13} />Da curadoria</h2>
      <div className="grid gap-2">
        {list.map((v) => (
          <div key={v.pid} className="rounded-[20px] border border-accent/25 bg-accent/[0.05] p-4">
            <p className="font-serif text-[19px] leading-snug">“{v.text}”</p>
            <Link to={`/u/${v.pid}`} className="mt-2 block text-[12px] text-mute">— {v.name}{v.handle ? ` ${v.handle}` : ''}{v.anchor ? ` · referência em ${v.anchor}` : v.level ? ` · ${v.level}` : ''}</Link>
          </div>
        ))}
        {can && (
          <button onClick={() => { setText(mine?.text ?? ''); setOpen(true) }} className="flex h-11 items-center justify-center gap-2 rounded-full border border-dashed border-white/15 text-[13px] text-mute">
            <Quote size={14} className="text-accent" />{mine ? 'Editar seu “por que ir”' : 'Escrever por que ir (com seu nome)'}
          </button>
        )}
      </div>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <p className="font-serif text-[24px] leading-tight">Por que ir no {place.name}?</p>
        <p className="mt-1 text-[13px] text-mute">Uma ou duas frases, do seu jeito: o que pedir, que hora vale, pra quem é. Sai com seu nome.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 280))} rows={4} placeholder="Ex.: balcão bom pra ir em dois; peça o negroni da casa e chegue antes das 21h que lota."
          className="mt-3 w-full rounded-[18px] border border-line bg-bg p-3 text-[14px] outline-none focus:border-accent/60" />
        <p className="mt-1 text-right text-[11px] text-faint">{text.length}/280</p>
        <div className="mt-2 flex gap-2">
          {mine && <Button variant="ghost" onClick={async () => { await pushVoice(place.id, ''); setOpen(false); await qc.invalidateQueries({ queryKey: ['voices-place', place.id] }) }}>Apagar</Button>}
          <Button className="flex-1" disabled={text.trim().length < 20} onClick={async () => {
            const ok = await pushVoice(place.id, text.trim())
            if (!ok) { toast('Não deu pra salvar agora'); return }
            track('voice_saved', { id: place.id }); setOpen(false)
            await qc.invalidateQueries({ queryKey: ['voices-place', place.id] })
          }}>Publicar</Button>
        </div>
      </Sheet>
    </section>
  )
}

/** N1: curador põe o lugar nos "rolês da semana" daqui da ficha */
export function WeeklyPick({ place }: { place: Place }) {
  const can = useCanCurate()
  const toast = useToast()
  const qc = useQueryClient()
  const w = useQuery({ queryKey: ['weekly'], queryFn: weekly, staleTime: 5 * 60_000, enabled: can })
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  if (!can || place.kind === 'evento') return null
  const inIt = !!w.data?.current && w.data.items.some((x) => x.placeId === place.id)
  return (
    <>
      <button onClick={async () => {
        if (inIt) { await pushWeekly(place.id, '', true); await qc.invalidateQueries({ queryKey: ['weekly'] }); toast('Saiu dos rolês da semana'); return }
        setOpen(true)
      }} className="hit flex items-center gap-2 text-[13px] text-accent underline-offset-4 hover:underline">
        <CalendarHeart size={15} />{inIt ? 'Nos rolês da semana · tirar' : 'Pôr nos rolês da semana'}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)}>
        <p className="font-serif text-[24px] leading-tight">Rolê da semana</p>
        <p className="mt-1 text-[13px] text-mute">Até 3 por curador por semana. A frase aparece no início do app com seu nome.</p>
        <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 140))} placeholder="Ex.: quinta tem jazz ao vivo e chope a R$ 12 até as 20h"
          className="mt-3 h-12 w-full rounded-full border border-line bg-bg px-4 text-[14px] outline-none focus:border-accent/60" />
        <Button className="mt-3 w-full" disabled={note.trim().length < 8} onClick={async () => {
          const r = await pushWeekly(place.id, note.trim())
          if (!r?.ok) { toast('Não entrou: limite da semana ou sem conexão'); return }
          track('weekly_pick', { id: place.id }); setOpen(false); setNote('')
          await qc.invalidateQueries({ queryKey: ['weekly'] })
          toast('Entrou nos rolês da semana')
        }}>Publicar</Button>
      </Sheet>
    </>
  )
}

/** N5: check-in (só a até 200 m do lugar) e quantas pessoas da comunidade estiveram lá */
export function CheckinBlock({ place }: { place: Place }) {
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['checkins', place.id], queryFn: () => placeCheckins(place.id), staleTime: 60_000 })
  const [busy, setBusy] = useState(false)
  const lat = place.lat ?? place.shared?.la, lng = place.lng ?? place.shared?.lo
  if (place.kind === 'evento') return null
  const recent = q.data?.mine && Date.now() - q.data.mine < 6 * 3600_000
  async function go() {
    if (lat == null || lng == null) { toast('Esse lugar ainda não tem localização pra conferir'); return }
    if (!('geolocation' in navigator)) { toast('Seu celular não liberou a localização'); return }
    setBusy(true)
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const m = Math.hypot((pos.coords.latitude - lat) * 111_000, (pos.coords.longitude - lng) * 102_000)
      if (m > 200 + Math.min(150, pos.coords.accuracy ?? 0)) { setBusy(false); toast(`Você está a ~${m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`}. O check-in vale lá no lugar.`); return }
      const r = await pushCheckin(place.id, place.name)
      setBusy(false)
      if (!r) { toast('Sem conexão agora'); return }
      track('checkin', { id: place.id })
      toast('Check-in feito. Depois conta como foi!')
      await qc.invalidateQueries({ queryKey: ['checkins', place.id] })
    }, () => { setBusy(false); toast('Libere a localização pra fazer check-in') }, { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 })
  }
  return (
    <div className="mt-6 flex items-center gap-3 rounded-[20px] border border-line p-3.5">
      <MapPinCheck size={18} className="shrink-0 text-accent" />
      <p className="flex-1 text-[13px] text-ink/85">
        {q.data?.n ? <><b className="font-medium">{q.data.n}</b> {q.data.n === 1 ? 'pessoa esteve' : 'pessoas estiveram'} aqui pelo rolê</> : 'Tá aqui agora?'}
      </p>
      <button disabled={busy || !!recent} onClick={go} className={cx('h-9 rounded-full px-3.5 text-[13px]', recent ? 'bg-accent/15 text-accent' : 'bg-accent text-accent-ink')}>
        {recent ? 'Você está aqui' : busy ? 'Conferindo…' : 'Check-in'}
      </button>
    </div>
  )
}

/** N14: cardápio lido pela IA (foto que a casa ou a curadoria mandou); busca por prato usa esse índice */
export function MenuBlock({ place, canUpload }: { place: Place; canUpload: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['menu', place.id], queryFn: () => placeMenu(place.id), staleTime: 60_000, refetchInterval: (x) => (x.state.data?.status === 'lendo' ? 4000 : false) })
  const [filter, setFilter] = useState('')
  const [all, setAll] = useState(false)
  const items = q.data?.items ?? []
  if (!items.length && !canUpload && q.data?.status !== 'lendo') return null
  const shown = items.filter((x) => !filter || `${x.n} ${x.c ?? ''}`.toLowerCase().includes(filter.toLowerCase()))
  async function up(file: File, append: boolean) {
    try {
      const data = await shrink(file)
      const r = await uploadMenu(place.id, data, append)
      if (!r?.ok) { toast('Não deu pra enviar o cardápio'); return }
      track('menu_upload', { id: place.id })
      toast('A IA está lendo o cardápio…')
      await qc.invalidateQueries({ queryKey: ['menu', place.id] })
    } catch { toast('Foto inválida') }
  }
  const byCat = shown.slice(0, all ? 200 : 12)
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 text-[13px] uppercase tracking-[0.14em] text-mute"><BookOpenText size={13} />Cardápio</h2>
      {q.data?.status === 'lendo' && <p className="mb-2 text-[12px] text-accent">A IA está lendo a foto do cardápio…</p>}
      {q.data?.status === 'ilegivel' && <p className="mb-2 text-[12px] text-amber-200">Não deu pra ler essa foto. Tente uma mais reta e com luz.</p>}
      {items.length > 8 && (
        <label className="mb-2 flex h-10 items-center gap-2 rounded-full border border-line px-3"><Search size={14} className="text-mute" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Procurar no cardápio" className="flex-1 bg-transparent text-[13px] outline-none" /></label>
      )}
      {items.length > 0 && (
        <ul className="divide-y divide-line rounded-[20px] border border-line">
          {byCat.map((x, i) => (
            <li key={i} className="flex items-baseline gap-2 px-4 py-2 text-[13px]">
              <span className="flex-1">{x.n}{x.c && <span className="ml-1.5 text-[11px] text-faint">{x.c}</span>}</span>
              {x.p ? <span className="text-mute">R$ {x.p.toFixed(2).replace('.', ',')}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {shown.length > 12 && !all && <button onClick={() => setAll(true)} className="mt-2 text-[12px] text-mute underline">Ver os {shown.length} itens</button>}
      {items.length > 0 && <p className="mt-1.5 text-[11px] text-faint">Lido por IA de uma foto do cardápio{q.data?.at ? ` em ${new Date(q.data.at).toLocaleDateString('pt-BR')}` : ''}. Preços podem ter mudado.</p>}
      {canUpload && (
        <div className="mt-3 flex gap-2">
          <label className="flex h-10 flex-1 cursor-pointer items-center justify-center rounded-full border border-dashed border-white/15 text-[12px] text-mute">
            {items.length ? 'Trocar cardápio (foto)' : 'Enviar foto do cardápio'}
            <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void up(f, false); e.target.value = '' }} />
          </label>
          {items.length > 0 && (
            <label className="flex h-10 flex-1 cursor-pointer items-center justify-center rounded-full border border-dashed border-white/15 text-[12px] text-mute">
              + outra página
              <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void up(f, true); e.target.value = '' }} />
            </label>
          )}
        </div>
      )}
    </section>
  )
}

/** N7: reservar com um toque depois que o rolê fechou: WhatsApp com mensagem pronta (dia, hora, quantas pessoas),
 *  ligação se o número é fixo, ou busca "reservar" no Google */
export function ReserveLink({ place, size, time, className }: { place: Place; size?: number; time?: string; className?: string }) {
  const q = useQuery({ queryKey: ['glive', place.id, false], queryFn: () => liveInfo(place), enabled: !!place.source, staleTime: Infinity, gcTime: 30 * 60_000, retry: false })
  const phone = q.data?.ok ? q.data.info.phone : undefined
  const digits = phone?.replace(/\D/g, '') ?? ''
  const mobile = digits.length === 11 && digits[2] === '9'
  const msg = `Oi! Vim pelo rolê. Queria reservar mesa pra ${size ?? 'um grupo de'} ${size === 1 ? 'pessoa' : 'pessoas'}${time ? ` ${/^\d/.test(time) ? 'às' : 'no'} ${time}` : ''}. Tem disponibilidade?`
  const cls = className ?? 'flex h-10 items-center justify-center gap-1.5 rounded-full bg-accent text-[12px] font-medium text-accent-ink'
  if (mobile) return <a href={`https://wa.me/55${digits}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer" className={cls} onClick={() => track('reserve_tap', { via: 'whatsapp' })}><MessageCircle size={13} />Reservar no WhatsApp</a>
  if (digits) return <a href={`tel:+55${digits}`} className={cls} onClick={() => { void navigator.clipboard?.writeText(msg).catch(() => {}); track('reserve_tap', { via: 'tel' }) }}><Phone size={13} />Ligar pra reservar</a>
  return <a href={`https://www.google.com/search?q=${encodeURIComponent(`reservar ${place.name} ${place.hood}`)}`} target="_blank" rel="noreferrer" className={cls} onClick={() => track('reserve_tap', { via: 'busca' })}><Search size={13} />Como reservar</a>
}
