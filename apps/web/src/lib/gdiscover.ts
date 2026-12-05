import type { Criteria, Home, Niche, Place } from './types'
import { FIELDS, toPlace } from './places'
import { hoodCoord } from './hours'
import { registerPlace } from '../data/seeds/places'
import { track } from './track'
import { googleJson } from './gcache'

/* Descoberta só pelo Google (Text Search, campos Pro: 5.000 grátis/mês; teto mensal no servidor, gbudget.ts).
   Só entram lugares em funcionamento (businessStatus OPERATIONAL). Cada resposta fica 10 dias no aparelho
   (gcache.ts): a mesma busca não vai de novo ao Google. Sem OpenStreetMap (dados desatualizados): sem Google,
   a lista fica com os curados da comunidade. */

const KEY = import.meta.env.VITE_PLACES_KEY as string | undefined
const DEVICE_DAILY = 60
const RADIUS = 5000

const QUERY: Record<Niche, string> = {
  jazz: 'bar com música ao vivo jazz', listening: 'listening bar vinil', eletronica: 'balada música eletrônica',
  drinks: 'bar de drinks coquetelaria', boteco: 'boteco', gastronomia: 'restaurante', 'ao-ar-livre': 'bar ao ar livre', cafe: 'cafeteria café especial',
  samba: 'roda de samba', rock: 'bar de rock', indie: 'bar alternativo',
} as Record<Niche, string>

const dayKey = () => `role.gdisc.${new Date().toLocaleDateString('sv-SE')}`
const used = () => { try { return Number(localStorage.getItem(dayKey()) ?? 0) } catch { return 0 } }
const spend = (n = 1) => { try { localStorage.setItem(dayKey(), String(Math.max(0, used() + n))) } catch { /* */ } }

/** limites do dia batidos neste aparelho (a tela avisa em vez de falhar em silêncio). Calculado na hora:
 *  antes era uma bandeira que, uma vez ligada, só desligava ao fechar o app (no iPhone o PWA fica dias aberto). */
export const limits = {
  get basic() { return used() >= DEVICE_DAILY },
  get rich() { return richUsed() >= RICH_DAILY },
}

const done = new Map<string, Promise<Place[]>>() // memória da sessão: mesma busca não repete
const km = (a: { lat: number; lng: number }, b: Place) => (b.lat == null || b.lng == null ? 99 : Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 102))

/** Google recusou por cota (429/403): por 10 min nem tenta (a lista segue com os curados) */
let googleDownUntil = 0
export const googleDown = () => Date.now() < googleDownUntil

export async function discover(query: string, center: { lat: number; lng: number }, radius = RADIUS): Promise<Place[]> {
  if (!KEY) return []
  const ck = `${query}|${center.lat.toFixed(2)},${center.lng.toFixed(2)}|${radius}`
  if (!done.has(ck)) {
    done.set(ck, (async () => {
      const res = await googleJson<{ places?: Parameters<typeof toPlace>[0][] }>(`ts|${ck}`, 'text_pro', () => {
        track('google_call', { sku: 'text_pro' })
        return fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY, 'X-Goog-FieldMask': FIELDS },
          body: JSON.stringify({
            textQuery: query, languageCode: 'pt-BR', regionCode: 'BR', pageSize: 20,
            locationBias: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius } },
          }),
          signal: AbortSignal.timeout(8000),
        })
      }, () => !googleDown() && used() < DEVICE_DAILY)
      if (!res.ok) { done.delete(ck); if (res.status === 429 || res.status === 403) googleDownUntil = Date.now() + 10 * 60_000; return [] }
      if (!res.cached) spend()
      const out: Place[] = []
      for (const g of res.data.places ?? []) {
        if (g.businessStatus && g.businessStatus !== 'OPERATIONAL') continue // fechou (temporária ou definitivamente)
        const p: Place = { ...toPlace(g, query), curation: 'base' }
        if (km(center, p) > (radius / 1000) * 1.3) continue
        registerPlace(p)
        out.push(p)
      }
      return out
    })())
  }
  return done.get(ck)!
}

/** feed do cadastro/abertura: lugares abertos em até 5 km que combinam com o gosto (até 3 estilos = 3 buscas) */
export async function discoverForTaste(center: { lat: number; lng: number } | undefined, niches: Niche[]) {
  if (!center) return 0
  const qs = (niches.length ? niches : (['drinks', 'boteco'] as Niche[])).slice(0, 3).map((n) => QUERY[n] ?? 'bar')
  const lists = await Promise.all(qs.map((q) => discover(q, center)))
  return new Set(lists.flat().map((p) => p.id)).size
}

/* ---------- pedido: busca rica (1 chamada) com confirmação ao vivo ----------
   Text Search com nota, horário e atributos (área externa, cerveja, grupo, música): faixa Enterprise + Atmosphere
   (1.000 grátis/mês) — uma chamada por pedido traz até 20 lugares já com o que precisa ser confirmado. */
const RICH = [FIELDS, 'places.priceRange', 'places.rating', 'places.userRatingCount', 'places.regularOpeningHours', 'places.outdoorSeating', 'places.servesBeer',
  'places.goodForGroups', 'places.liveMusic', 'places.servesCocktails'].join(',')
const RICH_DAILY = 20
const richKey = () => `role.grich.${new Date().toLocaleDateString('sv-SE')}`
const richUsed = () => { try { return Number(localStorage.getItem(richKey()) ?? 0) } catch { return 0 } }
const refundRich = () => { try { localStorage.setItem(richKey(), String(Math.max(0, richUsed() - 1))) } catch { /* */ } }

interface GHours { periods?: { open: { day: number; hour: number; minute?: number }; close?: { day: number; hour: number; minute?: number } }[] }
/** horário do Google → períodos do app (dia 0 = domingo nos dois); fecha depois da meia-noite vira > 24 */
export function periodsFrom(h?: GHours): Place['periods'] | null {
  if (!h?.periods?.length) return null
  if (h.periods.length === 1 && !h.periods[0].close) return [{ days: [0, 1, 2, 3, 4, 5, 6], open: 0, close: 24 }]
  return h.periods.filter((p) => p.close).map((p) => {
    const open = p.open.hour + (p.open.minute ?? 0) / 60
    let close = p.close!.hour + (p.close!.minute ?? 0) / 60
    if (p.close!.day !== p.open.day || close <= open) close += 24
    return { days: [p.open.day], open, close }
  })
}

/** tira do texto o que não é "o quê" (distância, dia, hora, quantas pessoas) — o Google entende o resto */
export function cleanQuery(text: string) {
  return text.toLowerCase()
    .replace(/\b(ate|até|em|num raio de|raio de|no m[aá]ximo|a)\s*\d{1,2}\s*(km|quil[oô]metros?)\b/g, ' ')
    .replace(/\b(da|na|perto da|pela)?\s*minha regi[aã]o\b|\bperto de (mim|casa)\b|\baqui perto\b|\bperto daqui\b/g, ' ')
    .replace(/\b(no|na|de|do|nesse|nessa|neste|nesta|pra|para|à|a)?\s*(fim|final) d[ae] (tarde|semana)\b/g, ' ')
    .replace(/\b(de|na|no|nesta|neste|nessa|nesse|essa|esse|pra|para|à|a)?\s*(segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo)(-feira)?\b/g, ' ')
    .replace(/\b(hoje|amanh[aã]|agora|[àa] noite|de noite|[àa] tarde|de tarde|de manh[aã])\b/g, ' ')
    .replace(/\b(pra|para|com|somos)?\s*\d{1,3}\s*(pessoas|amigos|amigas)\b|\bat[eé]\s*r?\$?\s*\d{2,4}\s*(reais|conto)?\b|\br\$\s*\d+/g, ' ')
    .replace(/\s+/g, ' ').trim()
}

/** pedido: busca a frase do pedido (limpa) com raio de verdade (retângulo), já confirmando nota/horário/atributos */
export async function discoverForRequest(c: Criteria, home?: Home, text = '') {
  const at = c.hood ? hoodCoord(c.hood) : undefined
  const center = at ? { lat: at[0], lng: at[1] } : home
  if (!center || !KEY) return 0
  // referência geocodificada (estação, metrô, parque): raio um pouco maior que o de bairro
  const radiusKm = c.where ? 3 : c.hood ? 2.5 : Math.min(20, c.maxKm ?? 5)
  const kinds = c.niches.length ? c.niches.slice(0, 2).map((x) => QUERY[x] ?? 'bar').join(' ') : 'bar'
  let q = cleanQuery(text)
  // com referência, a frase inteira confunde a busca ("perto da estação bar pra tomar uma…"): vai o tipo + o lugar
  if (c.where && c.hood) q = `${kinds} perto de ${c.hood}`
  else if (q.split(' ').length < 2) q = kinds + (q ? ` ${q}` : '')
  if (c.hood && !q.toLowerCase().includes(c.hood.toLowerCase())) q += ` ${c.hood}`
  const ck = `rich|${q}|${center.lat.toFixed(2)},${center.lng.toFixed(2)}|${radiusKm}`
  if (done.has(ck)) return (await done.get(ck)!).length
  if (richUsed() >= RICH_DAILY && !googleDown()) {
    // sem cota rica no aparelho: cai pra busca simples (sem confirmação)
    const lists = await Promise.all((c.niches.length ? c.niches.slice(0, 2) : (['drinks'] as Niche[])).map((x) => discover(QUERY[x] ?? 'bar', center, radiusKm * 1000)))
    return lists.flat().length
  }
  done.set(ck, (async () => {
    type G = Parameters<typeof toPlace>[0] & { rating?: number; userRatingCount?: number; regularOpeningHours?: GHours; outdoorSeating?: boolean; servesBeer?: boolean; goodForGroups?: boolean; liveMusic?: boolean; servesCocktails?: boolean }
    const dLa = radiusKm / 111, dLo = radiusKm / 102
    const res = await googleJson<{ places?: G[] }>(`tr|${ck}`, 'text_ent_atm', () => {
      try { localStorage.setItem(richKey(), String(richUsed() + 1)) } catch { /* */ }
      track('google_call', { sku: 'text_ent_atm' })
      return fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY, 'X-Goog-FieldMask': RICH },
        body: JSON.stringify({
          textQuery: q, languageCode: 'pt-BR', regionCode: 'BR', pageSize: 20,
          locationRestriction: { rectangle: { low: { latitude: center.lat - dLa, longitude: center.lng - dLo }, high: { latitude: center.lat + dLa, longitude: center.lng + dLo } } },
        }),
        signal: AbortSignal.timeout(8000),
      })
    }, () => !googleDown())
    if (!res.ok) { done.delete(ck); if (res.status !== 0) refundRich(); if (res.status === 429 || res.status === 403) googleDownUntil = Date.now() + 10 * 60_000; return [] }
    const out: Place[] = []
    for (const g of res.data.places ?? []) {
      if (g.businessStatus && g.businessStatus !== 'OPERATIONAL') continue
      const base = toPlace(g, q)
      if (km(center, base) > radiusKm) continue // raio pedido, em linha reta
      const periods = periodsFrom(g.regularOpeningHours)
      const p: Place = {
        ...base, curation: 'base', ...(periods ? { periods } : {}),
        live: { rating: g.rating, count: g.userRatingCount, outdoor: g.outdoorSeating, beer: g.servesBeer, groups: g.goodForGroups, music: g.liveMusic, cocktails: g.servesCocktails, hours: !!periods },
      }
      registerPlace(p, true)
      out.push(p)
    }
    return out
  })())
  let n = (await done.get(ck)!).length
  // pouca coisa no raio da referência: amplia uma vez com a busca básica (mais barata) até o dobro do raio
  if (n < 3 && c.hood) n += (await discover(`${kinds} ${c.hood}`, center, radiusKm * 2000)).length
  return n
}

/** centro de quem usa: região do cadastro ou centro do bairro escolhido */
export function centerOf(me?: { home?: Home; hood?: string } | null) {
  if (me?.home) return { lat: me.home.lat, lng: me.home.lng }
  const h = me?.hood ? hoodCoord(me.hood) : undefined
  return h ? { lat: h[0], lng: h[1] } : undefined
}

/** referência do pedido ("estação São Miguel Paulista") → coordenada pelo Google (Text Search com só nome e local:
 *  faixa Pro, a mesma da busca básica; entra no teto mensal). Mais certeiro que o OpenStreetMap pra estação/metrô. */
/** bias: centro da busca (região de quem pede); null = sem viés (a cidade já vem no texto) */
export async function geocodeWhere(q: string, bias: { lat: number; lng: number } | null = { lat: -23.55, lng: -46.63 }): Promise<{ name: string; lat: number; lng: number } | null> {
  if (!KEY) return null
  const res = await googleJson<{ places?: { displayName?: { text: string }; location?: { latitude: number; longitude: number } }[] }>(
    `tg|${q.toLowerCase()}|${bias ? `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}` : '-'}`, 'text_pro', () => {
      track('google_call', { sku: 'text_pro', why: 'where' })
      return fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY, 'X-Goog-FieldMask': 'places.displayName,places.location' },
        body: JSON.stringify({ textQuery: q, languageCode: 'pt-BR', regionCode: 'BR', pageSize: 1, ...(bias ? { locationBias: { circle: { center: { latitude: bias.lat, longitude: bias.lng }, radius: 50000 } } } : {}) }),
        signal: AbortSignal.timeout(5000),
      })
    }, () => !googleDown())
  const g = res.ok ? res.data.places?.[0] : undefined
  return g?.location ? { name: g.displayName?.text ?? q, lat: g.location.latitude, lng: g.location.longitude } : null
}

/** coordenada (GPS) → bairro e cidade pelo Google: os comércios mais perto (400 m, depois 2 km) trazem o endereço
 *  com bairro (sublocality) e cidade. Substitui o Nominatim/OpenStreetMap. */
export async function reverseGeo(lat: number, lng: number): Promise<{ hood?: string; city?: string } | null> {
  if (!KEY) return null
  type AC = { longText: string; types: string[] }
  for (const radius of [400, 2000]) {
    const res = await googleJson<{ places?: { addressComponents?: AC[] }[] }>(`rv|${lat.toFixed(3)},${lng.toFixed(3)}|${radius}`, 'text_pro', () => {
      track('google_call', { sku: 'text_pro', why: 'reverse' })
      return fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY, 'X-Goog-FieldMask': 'places.addressComponents' },
        body: JSON.stringify({ textQuery: 'padaria mercado farmácia restaurante', languageCode: 'pt-BR', regionCode: 'BR', pageSize: 5, rankPreference: 'DISTANCE',
          locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius } } }),
        signal: AbortSignal.timeout(6000),
      })
    }, () => !googleDown())
    if (!res.ok) return null
    for (const p of res.data.places ?? []) {
      const ac = p.addressComponents ?? []
      const hood = ac.find((c) => c.types.includes('sublocality_level_1') || c.types.includes('sublocality') || c.types.includes('neighborhood'))?.longText
      const city = ac.find((c) => c.types.includes('administrative_area_level_2') || c.types.includes('locality'))?.longText
      if (hood || city) return { hood, city }
    }
  }
  return null
}
