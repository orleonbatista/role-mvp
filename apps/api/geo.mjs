// CEP → endereço (BrasilAPI, depois ViaCEP: base dos Correios). Sem coordenada aqui: o app transforma o endereço em
// coordenada pelo Google (lib/gdiscover.ts geocodeWhere), com cache. Nada de OpenStreetMap/Nominatim.
const cache = new Map()

/** CEP (8 dígitos) → { street, hood, city, uf } ou null se não existe */
export async function cepAddress(cep) {
  if (cache.has(cep)) return cache.get(cep)
  let out = null
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cep/v1/${cep}`, { signal: AbortSignal.timeout(8000) })
    if (r.ok) { const j = await r.json(); out = { street: j.street ?? '', hood: j.neighborhood ?? '', city: j.city ?? '', uf: j.state ?? '' } }
  } catch { /* tenta o ViaCEP */ }
  if (!out?.city) {
    const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(8000) })
    const j = r.ok ? await r.json() : {}
    out = j.erro || !j.localidade ? null : { street: j.logradouro ?? '', hood: j.bairro ?? '', city: j.localidade, uf: j.uf ?? '' }
  }
  if (out) out = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, String(v).slice(0, 60)]))
  cache.set(cep, out)
  if (cache.size > 2000) cache.delete(cache.keys().next().value)
  return out
}
