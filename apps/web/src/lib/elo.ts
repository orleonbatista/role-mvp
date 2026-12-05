/** ranking pessoal do "este ou aquele" (N6): Elo por lugar, guardado só no aparelho */
const ELO_KEY = 'role.elo'
export type Elo = Record<string, number>
export const readElo = (): Elo => { try { return JSON.parse(localStorage.getItem(ELO_KEY) ?? '{}') } catch { return {} } }
export const saveElo = (e: Elo) => { try { localStorage.setItem(ELO_KEY, JSON.stringify(e)) } catch { /* */ } }
/** preferência (-1..1) pro ranqueador: só lugares já comparados */
export function eloBoost(placeId: string): number {
  const e = readElo()[placeId]
  return e === undefined ? 0 : Math.max(-1, Math.min(1, (e - 1000) / 200))
}
