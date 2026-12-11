import { blockReason } from './gbudget'
import { googleDown, limits } from './gdiscover'

/* Por que a busca ficou sem Google. Antes toda falha virava "limite do dia", o que escondia a causa: em dez/2026 o
   Google recusava a chave (403/429) com folga no teto do mês, e a tela dizia que o limite do dia tinha acabado. */
export type GoogleWhy = 'aparelho' | 'dia' | 'mes' | 'google' | 'servidor'

export function googleWhy(): GoogleWhy | null {
  if (limits.basic) return 'aparelho'
  const b = blockReason('text_pro') ?? blockReason('text_ent_atm')
  if (b === 'dia') return 'dia'
  if (b === 'cap') return 'mes'
  if (googleDown()) return 'google'
  if (b === 'error') return 'servidor'
  return null
}

/** causa (começa a frase) e quando volta */
export const WHY_TEXT: Record<GoogleWhy, { cause: string; when: string }> = {
  aparelho: { cause: 'Este celular já usou as buscas no Google de hoje', when: 'Amanhã a busca completa volta.' },
  dia: { cause: 'Acabou a cota do dia de buscas no Google do rolê', when: 'A busca completa volta amanhã de manhã.' },
  mes: { cause: 'Acabou a cota do mês de buscas no Google do rolê', when: 'A busca completa volta no dia 1º.' },
  google: { cause: 'O Google recusou a busca agora (limite da conta no Google)', when: 'Tenta de novo mais tarde.' },
  servidor: { cause: 'Não consegui falar com o servidor do rolê pra liberar a busca no Google', when: 'Tenta de novo em alguns minutos.' },
}
