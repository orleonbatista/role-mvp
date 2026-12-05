import Dexie, { type Table } from 'dexie'
import type { GoogleSku } from '../data/remote'
import { reserve } from './gbudget'

/* Cache do Google no aparelho (IndexedDB), por 10 dias (o pedido era "no mínimo 7"): a mesma busca, ficha,
   referência ou foto não é pedida de novo ao Google nesse prazo — não gasta cota diária nem a franquia do mês.
   Só respostas que deram certo entram. Ambiente de teste: em produção a regra é guardar só place_id e lat/lng. */
export const GCACHE_TTL = 10 * 86_400_000

interface Row { k: string; v: unknown; at: number }
class GDb extends Dexie {
  kv!: Table<Row, string>
  constructor() {
    super('role-gcache')
    this.version(1).stores({ kv: 'k, at' })
  }
}
let db: GDb | null = null
try { db = new GDb() } catch { db = null }
// faxina: o que passou de 30 dias sai (uma vez por abertura)
void db?.kv.where('at').below(Date.now() - 30 * 86_400_000).delete().catch(() => {})

export async function cget<T>(k: string, maxAge = GCACHE_TTL): Promise<T | undefined> {
  try {
    const r = await db?.kv.get(k)
    return r && Date.now() - r.at < maxAge ? (r.v as T) : undefined
  } catch { return undefined }
}
export async function cset(k: string, v: unknown) {
  try { await db?.kv.put({ k, v, at: Date.now() }) } catch { /* sem espaço: segue sem cache */ }
}

/** resposta JSON do Google com cache: devolve do aparelho se tiver; senão reserva a cota (sku), chama e guarda.
 *  guard: limite do aparelho, só conta quando vai mesmo ao Google */
export async function googleJson<T>(key: string, sku: GoogleSku, call: () => Promise<Response>, guard?: () => boolean):
  Promise<{ ok: true; data: T; cached: boolean } | { ok: false; status: number }> {
  const hit = await cget<T>(key)
  if (hit !== undefined) return { ok: true, data: hit, cached: true }
  if (guard && !guard()) return { ok: false, status: 0 }
  if (!(await reserve(sku))) return { ok: false, status: 0 }
  try {
    const r = await call()
    if (!r.ok) return { ok: false, status: r.status }
    const data = (await r.json()) as T
    void cset(key, data)
    return { ok: true, data, cached: false }
  } catch { return { ok: false, status: -1 } }
}
