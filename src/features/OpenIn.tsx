import { useQuery } from '@tanstack/react-query'
import { Car, Navigation, TrainFront, MapPinned, CalendarPlus, CalendarCheck, MessageCircle, ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Place } from '../lib/types'
import { Sheet } from '../ui/Sheet'
import { useToast } from '../ui/Toast'
import { track } from '../lib/track'
import { apiBase } from '../mocks/remote'

/* "Abrir em…": o rolê não reimplementa o que outros apps já fazem bem — leva o lugar e a data pra eles.
   Tudo por links públicos dos próprios apps (nenhuma conta, chave ou API paga):
   Uber (universal link), Waze, Google Maps (carro e transporte público), Apple Maps, Google Agenda,
   Calendário do iPhone/Outlook (.ics gerado pelo servidor, sem guardar nada) e WhatsApp Eventos (texto copiado + Events Home). */

const H = 3_600_000
export type OpenMode = 'ir' | 'data'

interface Props { open: OpenMode | null; onClose: () => void; place: Place; when?: Date | null; title?: string; note?: string; link?: string }

export function OpenInSheet({ open, onClose, place, when, title, note, link }: Props) {
  const toast = useToast()
  const base = useQuery({ queryKey: ['api-base'], queryFn: () => apiBase(), staleTime: 60_000, enabled: open === 'data' })
  const has = place.lat != null && place.lng != null
  const ll = has ? `${place.lat},${place.lng}` : ''
  const addr = [place.name, place.address || place.hood, 'São Paulo'].filter(Boolean).join(', ')
  const gid = place.id.startsWith('g-') ? place.id.slice(2) : ''
  const gDest = `destination=${encodeURIComponent(has ? ll : addr)}${gid ? `&destination_place_id=${encodeURIComponent(gid)}` : ''}`
  const name = title ?? `Rolê: ${place.name}`
  const end = when ? new Date(when.getTime() + 3 * H) : null
  const f = (x: Date) => x.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const desc = [note && `"${note}"`, 'Combinado pelo rolê.'].filter(Boolean).join(' · ')

  const go: Item[] = [
    ...(has ? [{ k: 'uber', icon: <Car size={18} />, label: 'Uber', sub: 'já com o destino',
      href: `https://m.uber.com/ul/?action=setPickup&pickup=my_location&dropoff[latitude]=${place.lat}&dropoff[longitude]=${place.lng}&dropoff[nickname]=${encodeURIComponent(place.name)}&dropoff[formatted_address]=${encodeURIComponent(addr)}` }] : []),
    { k: 'waze', icon: <Navigation size={18} />, label: 'Waze', sub: 'de carro',
      href: has ? `https://waze.com/ul?ll=${encodeURIComponent(ll)}&navigate=yes` : `https://waze.com/ul?q=${encodeURIComponent(addr)}&navigate=yes` },
    { k: 'gmaps', icon: <MapPinned size={18} />, label: 'Google Maps', sub: 'rota de carro ou a pé', href: `https://www.google.com/maps/dir/?api=1&${gDest}` },
    { k: 'transit', icon: <TrainFront size={18} />, label: 'Metrô e ônibus', sub: 'transporte público no Google Maps', href: `https://www.google.com/maps/dir/?api=1&${gDest}&travelmode=transit` },
    { k: 'apple', icon: <MapPinned size={18} />, label: 'Apple Maps', sub: 'no iPhone',
      href: `https://maps.apple.com/?daddr=${encodeURIComponent(has ? ll : addr)}&q=${encodeURIComponent(place.name)}` },
  ]
  const ics = when && end && base.data
    ? `${base.data}/ics?${new URLSearchParams({ t: name, s: f(when), e: f(end), l: addr, d: desc, ...(link ? { u: link } : {}) })}`
    : null
  const date: Item[] = when && end ? [
    { k: 'gcal', icon: <CalendarPlus size={18} />, label: 'Google Agenda', sub: 'com o endereço e o link do rolê',
      href: `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(name)}&dates=${f(when)}/${f(end)}&details=${encodeURIComponent(link ? `${desc}\n${link}` : desc)}&location=${encodeURIComponent(addr)}` },
    ...(ics ? [{ k: 'ics', icon: <CalendarCheck size={18} />, label: 'Calendário do iPhone ou Outlook', sub: 'com lembrete 2 h antes', href: ics }] : []),
  ] : []
  const waEvent = async () => {
    const when2 = when ? when.toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
    const txt = [name, when2, addr, link].filter(Boolean).join('\n')
    let copied = false
    try { await navigator.clipboard.writeText(txt); copied = true } catch { /* sem permissão de cópia */ }
    track('open_in', { app: 'whatsapp_events', copied })
    toast(copied ? 'Dados copiados: cole no evento do WhatsApp' : 'Abra o WhatsApp e crie o evento')
    window.open('https://wa.me/settings/events-home', '_blank', 'noopener')
  }

  return (
    <Sheet open={!!open} onClose={onClose}>
      <p className="font-serif text-[26px] leading-none">{open === 'ir' ? `Ir pro ${place.name}` : 'Salvar a data'}</p>
      <p className="mt-1.5 text-[13px] text-mute">{open === 'ir' ? 'Abre direto no app que você usa.' : 'Leva o rolê pra sua agenda ou pro WhatsApp.'}</p>
      <div className="mt-4 grid gap-2">
        {(open === 'ir' ? go : date).map((it) => <Row key={it.k} it={it} />)}
        {open === 'data' && (
          <button onClick={waEvent} className="flex items-center gap-3 rounded-[16px] bg-surface p-3 text-left">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#25D366]/15 text-[#25D366]"><MessageCircle size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-[15px]">Evento no WhatsApp</span>
              <span className="block text-[12px] text-mute">copia nome, data e endereço; a turma confirma lá</span></span>
            <ExternalLink size={15} className="text-faint" aria-hidden />
          </button>
        )}
        {open === 'data' && !when && <p className="rounded-[16px] border border-dashed border-line p-3 text-[13px] text-faint">Sem horário definido no rolê: a agenda precisa de dia e hora.</p>}
      </div>
    </Sheet>
  )
}

interface Item { k: string; icon: ReactNode; label: string; sub: string; href: string }
function Row({ it }: { it: Item }) {
  return (
    <a href={it.href} target="_blank" rel="noreferrer" onClick={() => track('open_in', { app: it.k })} className="flex items-center gap-3 rounded-[16px] bg-surface p-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/[0.06] text-accent">{it.icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-[15px]">{it.label}</span><span className="block text-[12px] text-mute">{it.sub}</span></span>
      <ExternalLink size={15} className="text-faint" aria-hidden />
    </a>
  )
}
