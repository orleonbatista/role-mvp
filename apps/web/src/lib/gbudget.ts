import type { GoogleSku } from '../data/remote'

/* Teto mensal do Google: antes de cada chamada paga, o app reserva no servidor, que conta por SKU no mês e recusa
   ao chegar a 90% do gratuito. Sem servidor (fora do ar), não chama o Google: o teto vale mais que a busca.
   Quando o servidor diz "esgotou", o aparelho para de perguntar por 30 min (a lista segue com os curados). */
// por que está bloqueado: 'cap' = o servidor recusou (teto do mês); 'dia' = teto diário do console do Google;
// 'error' = não deu pra falar com o servidor
const blocked = new Map<GoogleSku, { until: number; why: 'cap' | 'dia' | 'error' }>()
export const googleBlocked = (sku: GoogleSku) => (blocked.get(sku)?.until ?? 0) > Date.now()
export const blockReason = (sku: GoogleSku) => (googleBlocked(sku) ? blocked.get(sku)!.why : null)

export async function reserve(sku: GoogleSku, n = 1): Promise<boolean> {
  if (googleBlocked(sku)) return false
  try {
    const { reserveGoogle } = await import('../data/remote')
    const r = await reserveGoogle(sku, n)
    if (r?.ok) return true
    blocked.set(sku, r ? { until: Date.now() + 30 * 60_000, why: r.scope === 'dia' ? 'dia' : 'cap' } : { until: Date.now() + 2 * 60_000, why: 'error' })
    return false
  } catch { return false }
}
