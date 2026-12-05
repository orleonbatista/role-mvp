// Peças comuns às Lambdas que rodam o backend Node (API e IA): leitura do SSM pelo endpoint IPv6 e repasse do
// evento da Function URL para um servidor HTTP local (as rotas continuam sendo as do PC).
import http from 'node:http'
import { GetParametersByPathCommand, SSMClient } from '@aws-sdk/client-ssm'
import { DEFAULT_ORIGINS } from '../http-util.mjs'

export async function ssmPath(path) {
  // SSM tem endpoint IPv6 (dual-stack): a VPC não tem NAT nem endpoint de interface
  const ssm = new SSMClient({ useDualstackEndpoint: true })
  const out = {}
  let NextToken
  do {
    const r = await ssm.send(new GetParametersByPathCommand({ Path: path, WithDecryption: true, NextToken }))
    for (const p of r.Parameters ?? []) out[p.Name.slice(path.length)] = p.Value
    NextToken = r.NextToken
  } while (NextToken)
  return out
}

/** origem do site publicado no CloudFront (o módulo web grava em /role/<env>/config/site_origin) entra na lista de CORS */
export function siteOrigins(config) {
  const list = (process.env.ALLOWED_ORIGINS ?? DEFAULT_ORIGINS).split(',').map((x) => x.trim()).filter(Boolean)
  if (config?.site_origin && !list.includes(config.site_origin)) list.push(config.site_origin)
  process.env.ALLOWED_ORIGINS = list.join(',')
  // prévia dinâmica (/og/r/:id) manda quem abre pro site da AWS, não pro GitHub Pages
  if (config?.site_origin && !process.env.ROLE_SITE_URL) process.env.ROLE_SITE_URL = config.site_origin
}

const BIN = /^(image\/|application\/octet-stream|font\/)/
export function forward(event, PORT) {
  const h = { ...event.headers }
  // IP real de quem chamou (limites por IP no server.mjs): CloudFront manda CloudFront-Viewer-Address "ip:porta"
  const viewer = h['cloudfront-viewer-address']
  h['cf-connecting-ip'] = viewer ? viewer.replace(/:\d+$/, '').replace(/^\[|\]$/g, '') : (h['x-forwarded-for'] ?? '').split(',')[0].trim()
  if (event.cookies?.length) h.cookie = event.cookies.join('; ')
  delete h['x-origin-verify']
  const body = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : null
  if (body) h['content-length'] = String(body.length)
  // /gw/* no CloudFront vira /* aqui (a função de borda já tira o prefixo; isto cobre chamada direta)
  const path = (event.rawPath ?? '/').replace(/^\/(gw|ai)(?=\/)/, '')
  const url = path + (event.rawQueryString ? `?${event.rawQueryString}` : '')
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method: event.requestContext?.http?.method ?? 'GET', path: url, headers: h }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        const type = String(res.headers['content-type'] ?? '')
        const headers = {}
        for (const [k, v] of Object.entries(res.headers)) if (k !== 'set-cookie' && k !== 'connection' && k !== 'transfer-encoding') headers[k] = Array.isArray(v) ? v.join(', ') : String(v)
        const bin = BIN.test(type)
        resolve({ statusCode: res.statusCode, headers, cookies: res.headers['set-cookie'], isBase64Encoded: bin, body: buf.toString(bin ? 'base64' : 'utf8') })
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

