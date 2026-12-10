import { useQuery } from '@tanstack/react-query'
import type { Place } from './types'
import { track } from './track'
import { reserve } from './gbudget'
import { cget, cset } from './gcache'
import { apiBase, gphotoLookup, gphotoStore } from '../data/remote'

/* Foto do Google nos cards e na ficha, nesta ordem:
   1. guardada neste aparelho (10 dias, IndexedDB);
   2. guardada no servidor (30 dias, compartilhada: quem viu primeiro já pagou a cota por todo mundo);
   3. Google (gasta 1 da franquia de fotos) → o servidor baixa e guarda pra próxima pessoa.
   Antes ficava só na memória da aba por 6 h e cada aparelho pagava de novo: com a cota diária baixa, as fotos sumiam. */
const KEY = import.meta.env.VITE_PLACES_KEY as string | undefined
const DAILY = 40
const k = () => `role.gphoto.${new Date().toLocaleDateString('sv-SE')}`
const used = () => { try { return Number(localStorage.getItem(k()) ?? 0) } catch { return DAILY } }
const bump = (n: number) => { try { localStorage.setItem(k(), String(Math.max(0, used() + n))) } catch { /* sem storage: used() já trava */ } }

async function photoUrl(name: string, w: number): Promise<string | null> {
  const ck = `ph|${name}|${w}`
  const local = await cget<string>(ck)
  if (local) return local
  const base = await apiBase()
  // servidor primeiro: endereço estável, sem gastar cota
  const shared = await gphotoLookup(name)
  if (shared && base) { const u = base + shared; void cset(ck, u); return u }
  if (!KEY || used() >= DAILY) return null
  // conta antes de esperar a rede: com vários cards abrindo juntos, todos liam "abaixo do limite" ao mesmo tempo e o
  // limite de 40 por dia podia passar
  bump(1)
  try {
    if (!(await reserve('photo'))) { bump(-1); return null }
    track('google_call', { sku: 'photo' })
    const r = await fetch(`https://places.googleapis.com/v1/${name}/media?maxWidthPx=${w}&skipHttpRedirect=true&key=${KEY}`, { signal: AbortSignal.timeout(8000) })
    const uri = r.ok ? ((await r.json()) as { photoUri?: string }).photoUri ?? null : null
    if (!uri) return null
    // o servidor guarda os bytes e devolve o endereço dele (estável); se não der, usa o do Google (temporário, 1 dia)
    const stored = await gphotoStore(name, uri)
    const out = stored && base ? base + stored : uri
    if (stored) void cset(ck, out) // endereço do Google é temporário: só o do servidor fica no aparelho
    return out
  } catch { return null }
}

/** foto do card (enabled = só os primeiros cards de cada lista, pra caber na franquia) */
// uma largura só pra miniatura e carrossel: a mesma foto vira o mesmo endereço guardado
export const PHOTO_W = 720
export function usePlacePhoto(p: Place, enabled: boolean, _w = PHOTO_W, name = p.photo?.name) {
  return usePlacePhotoQuery(enabled, name).data ?? null
}
export function usePlacePhotoQuery(enabled: boolean, name?: string) {
  return useQuery({
    queryKey: ['gphoto', name, PHOTO_W],
    queryFn: () => photoUrl(name!, PHOTO_W),
    enabled: enabled && !!name,
    staleTime: Infinity, gcTime: 60 * 60_000, retry: 1, retryDelay: 1500,
  })
}
