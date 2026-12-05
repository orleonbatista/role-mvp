import type { Home } from '../lib/types'
import { knownHoodNear } from '../lib/hours'
import { geoCep, isOnline } from './remote'
import { geocodeWhere, reverseGeo } from '../lib/gdiscover'

/* Região de quem usa: GPS ou CEP → coordenada arredondada (~1 km) + nome do bairro, tudo pelo Google (com cache de
   10 dias). CEP vira endereço pelos Correios (BrasilAPI/ViaCEP, no servidor) e o endereço vira coordenada no Google. */

const r2 = (x: number) => Math.round(x * 100) / 100

/** bairro usado no app: o conhecido mais perto, senão o nome da região */
export function hoodFor(h: Pick<Home, 'lat' | 'lng' | 'label'>) {
  return knownHoodNear(h.lat, h.lng) ?? h.label
}

export type GeoResult = { ok: true; home: Home } | { ok: false; reason: 'negado' | 'indisponivel' | 'cep' | 'naoachei' | 'offline' }

export function gpsPosition(): Promise<{ lat: number; lng: number } | 'negado' | 'indisponivel'> {
  return new Promise((res) => {
    if (!('geolocation' in navigator)) return res('indisponivel')
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: r2(p.coords.latitude), lng: r2(p.coords.longitude) }),
      (e) => res(e.code === e.PERMISSION_DENIED ? 'negado' : 'indisponivel'),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 600_000 },
    )
  })
}

export async function homeFromGps(): Promise<GeoResult> {
  const p = await gpsPosition()
  if (typeof p === 'string') return { ok: false, reason: p }
  const g = await reverseGeo(p.lat, p.lng)
  // sem Google: ainda dá pra usar a coordenada com o bairro conhecido mais perto
  const label = g?.hood ?? knownHoodNear(p.lat, p.lng, 4) ?? g?.city ?? 'Minha região'
  return { ok: true, home: { lat: p.lat, lng: p.lng, label: label.slice(0, 40), city: g?.city?.slice(0, 40), via: 'gps' } }
}

export async function homeFromCep(cep: string): Promise<GeoResult> {
  const digits = cep.replace(/\D/g, '')
  if (digits.length !== 8) return { ok: false, reason: 'cep' }
  const a = await geoCep(digits)
  // CEP que não existe e servidor fora são coisas diferentes pra quem está digitando
  if (!a) return { ok: false, reason: (await isOnline()) ? 'naoachei' : 'offline' }
  const place = [a.street, a.hood].filter(Boolean).join(', ')
  const g = (place && await geocodeWhere(`${place}, ${a.city} - ${a.uf}`, null)) || await geocodeWhere(`${a.hood || a.city}, ${a.city} - ${a.uf}`, null)
  if (!g) return { ok: false, reason: 'naoachei' }
  return { ok: true, home: { lat: r2(g.lat), lng: r2(g.lng), label: (a.hood || a.city).slice(0, 40), city: a.city.slice(0, 40), via: 'cep' } }
}
