import { useQuery } from '@tanstack/react-query'
import { curationMeta, type CurationMeta } from '../mocks/remote'
import { placeById } from '../mocks/seeds/places'
import type { Place } from './types'

/* Recuradoria. Um lugar muda com o tempo (troca de dono, cardápio, serviço), então a curadoria vence:
   - em dia: revisado há menos de 9 meses
   - revisar: entre 9 e 12 meses (aparece pros curadores na lista "pra revisar")
   - vencida: mais de 12 meses sem revisão. Continua aparecendo, mas sem o peso de "curado" no ranking
   Curador revisita e dá um veredito: continua bom / mudou algo (renova com observação) / piorou / fechou (sai). */
export const MONTH = 30 * 86_400_000
export const REVIEW_AFTER = 9 * MONTH
export const EXPIRE_AFTER = 12 * MONTH
/** lugares do catálogo do app (curados pela equipe no lançamento) contam a partir daqui até alguém revisar */
export const SEED_CURATED_AT = Date.UTC(2026, 10, 1)

export type CurationState = 'em-dia' | 'revisar' | 'vencida' | 'fora'
export function curationState(p: Place, now = Date.now()): CurationState {
  if (p.curationOff) return 'fora'
  // da comunidade sem data conhecida (servidor fora do ar): não inventa idade, conta como em dia
  const age = now - (p.curatedAt ?? (p.source ? now : SEED_CURATED_AT))
  return age > EXPIRE_AFTER ? 'vencida' : age > REVIEW_AFTER ? 'revisar' : 'em-dia'
}
export const STATE_LABEL: Record<CurationState, string> = { 'em-dia': 'Em dia', revisar: 'Revisar em breve', vencida: 'Curadoria vencida', fora: 'Saiu da curadoria' }

export function ageLabel(at?: number, now = Date.now()) {
  const d = Math.max(0, now - (at ?? SEED_CURATED_AT))
  const m = Math.floor(d / MONTH)
  if (m < 1) { const days = Math.floor(d / 86_400_000); return days < 1 ? 'hoje' : days === 1 ? 'ontem' : `há ${days} dias` }
  return m < 12 ? `há ${m} ${m === 1 ? 'mês' : 'meses'}` : `há ${Math.floor(m / 12)} ${m < 24 ? 'ano' : 'anos'}`
}

/** aplica o que o servidor sabe (data e veredito) nos lugares em memória */
export function applyCuration(meta: Record<string, CurationMeta> | null | undefined) {
  if (!meta) return
  for (const [id, m] of Object.entries(meta)) {
    const p = placeById.get(id)
    if (!p) continue
    p.curatedAt = m.at
    p.curationOff = m.verdict === 'piorou' || m.verdict === 'fechou' ? m.verdict : undefined
  }
}

/** metadados da curadoria, carregados uma vez e aplicados no catálogo */
export function useCurationMeta() {
  return useQuery({
    queryKey: ['curation-meta'], staleTime: 5 * 60_000,
    queryFn: async () => { const m = await curationMeta().catch(() => null); applyCuration(m); return m ?? {} },
  })
}

/** "curado há 3 meses" / "revisado ontem"; da comunidade sem data conhecida: só "curado pela comunidade" */
export function curatedLabel(p: Place) {
  if (p.curatedAt) return `${p.source ? 'curado' : 'revisado'} ${ageLabel(p.curatedAt)}`
  return p.source ? 'curado pela comunidade' : `curado ${ageLabel()}`
}
