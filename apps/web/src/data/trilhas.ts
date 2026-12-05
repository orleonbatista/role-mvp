/* Trilhas por ocasião (N2) e trilha patrocinada (N11): pedidos prontos que viram votação com um toque.
   Fonte: config/trilhas.json no repositório, lido em tempo de execução como o eventos.json (publicar = commit).
   Patrocínio: { "nome": "Casa X", "lugar": "<id do lugar>" } põe a casa fixa nas opções e mostra "patrocinado".
   Afiliados (N10): domínio de ingresso → parâmetros que vão no link (o id de afiliado entra aqui quando existir). */
import bundled from '../../../../config/trilhas.json'

export interface Trilha { id: string; emoji: string; titulo: string; texto: string; patrocinio?: { nome: string; lugar?: string } | null }
interface Config { trilhas: Trilha[]; afiliados: Record<string, string> }

const EVENTS_URL = import.meta.env.VITE_EVENTS_URL as string | undefined
const URL_ = EVENTS_URL?.replace(/eventos\.json$/, 'trilhas.json')
let cfg: Config = bundled as Config
let loading: Promise<Config> | null = null

function clean(x: unknown): Config | null {
  const c = x as Partial<Config> | null
  if (!c || !Array.isArray(c.trilhas)) return null
  const trilhas = c.trilhas.filter((t) => t && typeof t.id === 'string' && typeof t.texto === 'string' && typeof t.titulo === 'string').slice(0, 20)
    .map((t) => ({ id: t.id.slice(0, 40), emoji: String(t.emoji ?? '✨').slice(0, 4), titulo: t.titulo.slice(0, 40), texto: t.texto.slice(0, 200), patrocinio: t.patrocinio && typeof t.patrocinio.nome === 'string' ? { nome: t.patrocinio.nome.slice(0, 40), lugar: typeof t.patrocinio.lugar === 'string' ? t.patrocinio.lugar.slice(0, 130) : undefined } : null }))
  const afiliados = c.afiliados && typeof c.afiliados === 'object' ? Object.fromEntries(Object.entries(c.afiliados).filter(([k, v]) => typeof v === 'string' && /^[a-z0-9.-]+$/.test(k))) : {}
  return { trilhas, afiliados }
}

export function loadTrilhas(): Promise<Config> {
  if (!URL_) return Promise.resolve(cfg)
  if (!loading) loading = (async () => {
    try {
      const r = await fetch(`${URL_}?t=${Math.floor(Date.now() / 600_000)}`, { signal: AbortSignal.timeout(3000) })
      const c = r.ok ? clean(await r.json()) : null
      if (c) cfg = c
    } catch { /* fica o que veio no app */ }
    return cfg
  })()
  return loading
}

/** link de ingresso com os parâmetros de afiliado do domínio (se houver) */
export function affiliate(url: string): string {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    const k = Object.keys(cfg.afiliados).find((d) => host === d || host.endsWith(`.${d}`))
    if (!k) return url
    for (const [a, b] of new URLSearchParams(cfg.afiliados[k])) if (!u.searchParams.has(a)) u.searchParams.set(a, b)
    return u.toString()
  } catch { return url }
}
