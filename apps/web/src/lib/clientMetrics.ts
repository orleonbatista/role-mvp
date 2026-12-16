import { track } from './track'

/** Painel (ADR 41): erros do app e tempo de carregamento, medidos no aparelho e enviados como eventos comuns.
 *  Limites para não inflar a tabela: até 5 erros e 1 medida de carregamento por sessão. Nada de pilha nem URL completa. */
const MAX_ERRORS = 5
let errors = 0
const seen = new Set<string>()

function clean(msg: unknown) {
  return String(msg ?? 'erro')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '<email>')
    .replace(/\d{4,}/g, '#')
    .slice(0, 120)
}

function reportError(kind: 'erro' | 'promessa', msg: unknown) {
  if (errors >= MAX_ERRORS) return
  const m = clean(msg)
  if (seen.has(m)) return
  seen.add(m)
  errors++
  track('client_error', { kind, msg: m })
}

function measureLoad() {
  try {
    if (sessionStorage.getItem('role.vital')) return
    sessionStorage.setItem('role.vital', '1')
  } catch { /* sem sessionStorage: mede mesmo assim */ }
  let lcp = 0
  let po: PerformanceObserver | null = null
  try {
    po = new PerformanceObserver((list) => { for (const e of list.getEntries()) lcp = Math.max(lcp, e.startTime) })
    po.observe({ type: 'largest-contentful-paint', buffered: true })
  } catch { po = null }
  let sent = false
  const send = () => {
    if (sent) return
    sent = true
    po?.disconnect()
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    const r = (x?: number) => (x && Number.isFinite(x) && x > 0 ? Math.round(x) : undefined)
    track('web_vital', { lcp: r(lcp), ttfb: r(nav?.responseStart), dcl: r(nav?.domContentLoadedEventEnd) })
  }
  // o LCP só fecha quando a pessoa interage ou sai; 10 s cobre quem só olha
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send() }, { once: true })
  setTimeout(send, 10_000)
}

export function installClientMetrics() {
  if (typeof window === 'undefined' || import.meta.env.MODE === 'test') return
  addEventListener('error', (e) => reportError('erro', e.message))
  addEventListener('unhandledrejection', (e) => reportError('promessa', (e.reason as Error)?.message ?? e.reason))
  measureLoad()
}
