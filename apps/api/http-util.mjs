// utilitários HTTP comuns ao server.mjs (API) e à IA (ai.mjs)
export function send(res, status, body, origin) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

export function makeAllowedOrigin(origins) {
  return (origin) => {
    if (!origin) return null
    if (origins.includes(origin)) return origin
    // celulares na mesma rede rodando o dev server (http://192.168.x.x:5173)
    if (/^http:\/\/(192\.168|10)\.\d+\.\d+(\.\d+)?:51\d\d$/.test(origin)) return origin
    return null
  }
}

// limites por aparelho (sessão/X-Device) e, bem mais folgado, por IP: no Brasil a operadora põe muita gente atrás do
// mesmo IP (CGNAT) e a turma toda costuma estar no mesmo Wi-Fi; limitar só por IP barrava gente de verdade
export const who = (req, ip) => { const k = String(req.headers['x-session'] || req.headers['x-device'] || ''); return k ? `k:${k.slice(0, 64)}` : `ip:${ip}` }

export const DEFAULT_ORIGINS = 'https://orleonbatista.github.io,http://localhost:5173,http://localhost:4173'

// GET da mesma origem não leva cabeçalho Origin (app servido pelo próprio CloudFront chamando /gw/api/*):
// o navegador marca com Sec-Fetch-Site. Proteção contra site alheio, como o Origin; não é autenticação.
export const sameOrigin = (req) => req.headers['sec-fetch-site'] === 'same-origin'
