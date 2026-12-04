import type { Place } from '../lib/types'
import { fromSnap, snapOf, type PlaceSnap } from '../lib/places'
import { db } from '../db/db'
import { placeById, registerPlace } from './seeds/places'

/** registra um lugar do Google neste aparelho (catálogo em memória + resumo persistido) */
export async function rememberPlace(p: Place) {
  registerPlace({ ...p, curation: undefined })
  await db.gplaces.put({ id: p.id, snap: snapOf(p) }).catch(() => {})
}
/** resumos que chegaram de outro aparelho (link ou backend) */
export function adoptSnaps(snaps: unknown, max = 12): number {
  if (!Array.isArray(snaps)) return 0
  let n = 0
  for (const s of snaps.slice(0, max)) {
    const p = fromSnap(s)
    if (!p) continue
    const cur = placeById.get(p.id)
    if (!cur || (cur.curation === 'base' && p.curation !== 'base')) {
      registerPlace(p)
      // sem curadoria (Google ao vivo) fica só em memória; curado pela comunidade fica no aparelho
      if (p.curation !== 'base') void db.gplaces.put({ id: p.id, snap: s as PlaceSnap }).catch(() => {})
      n++
    }
  }
  return n
}
export async function loadGooglePlaces() {
  const all = await db.gplaces.toArray().catch(() => [])
  for (const r of all) { const p = fromSnap(r.snap); if (p) registerPlace(p) }
  // catálogo comunitário do backend (quando no ar): o que alguém já sugeriu aparece sem chamar o Google
  const remote = await import('./remote').then((m) => m.communityPlaces()).catch(() => null)
  if (remote) {
    adoptSnaps(remote, 500)
    // faxina: lugares do Google/OSM guardados no aparelho como "curados" sem estar no catálogo da comunidade
    // (bug antigo: resultado de busca do Google entrava sem a marca de "sem curadoria") voltam a ser "sem curadoria"
    const ok = new Set(remote.map((x) => (Array.isArray(x) ? String(x[0]) : '')))
    for (const p of placeById.values()) if (p.source && p.curation !== 'base' && !ok.has(p.id)) { p.curation = 'base'; if (p.tagline === 'Sugerido pela comunidade') p.tagline = p.kind === 'restaurante' ? 'Restaurante' : p.kind === 'balada' ? 'Balada' : 'Bar' }
  }
  // recuradoria: data da última revisão e veredito (piorou/fechou sai das recomendações)
  const meta = await import('./remote').then((m) => m.curationMeta()).catch(() => null)
  if (meta) (await import('../lib/curation')).applyCuration(meta)
}
/** resumos dos lugares do Google entre estes ids (para mandar junto no link / backend) */
/** resumos dos lugares da comunidade entre estes ids (o outro aparelho pode não tê-los) */
/** resumo dos lugares externos (Google) das opções: curados e também os sem curadoria (marcados 'b') */
export const snapsFor = (ids: string[], notes?: Map<string, string>) => ids.map((id) => placeById.get(id)).filter((p) => p && p.source).map((p) => snapOf(p!, notes?.get(p!.id)))
