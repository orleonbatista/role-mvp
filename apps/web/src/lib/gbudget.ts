import type { GoogleSku } from '../data/remote'

/* Teto mensal do Google: antes de cada chamada paga, o app reserva no servidor, que conta por SKU no mês e recusa
   ao chegar a 90% do gratuito. Sem servidor (fora do ar), não chama o Google: o teto vale mais que a busca.
   Quando o servidor diz "esgotou", o aparelho para de perguntar por 30 min (a lista segue com curados e OSM). */
const blocked = new Map<GoogleSku, number>()
export const googleBlocked = (sku: GoogleSku) => (blocked.get(sku) ?? 0) > Date.now()

export async function reserve(sku: GoogleSku, n = 1): Promise<boolean> {
  if (googleBlocked(sku)) return false
  try {
    const { reserveGoogle } = await import('../data/remote')
    const r = await reserveGoogle(sku, n)
    if (r?.ok) return true
    blocked.set(sku, Date.now() + (r ? 30 : 2) * 60_000)
    return false
  } catch { return false }
}
