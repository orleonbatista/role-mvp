// Trabalho que continua depois da resposta (push, nota de foto pela IA). No PC o processo segue vivo;
// na Lambda o contêiner congela quando o handler retorna, então o handler espera esta fila esvaziar (com teto).
export const pending = new Set()
export function track(p) {
  const w = Promise.resolve(p).catch(() => {}).finally(() => pending.delete(w))
  pending.add(w)
  return p
}
export async function drain(ms) {
  const until = Date.now() + ms
  while (pending.size && Date.now() < until) await Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, until - Date.now()))])
}
