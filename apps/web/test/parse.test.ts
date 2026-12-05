// Regras de leitura do pedido (sem IA): local, grupo. Roda no CI com `npm run test:unit`.
import assert from 'node:assert/strict'
import { parseRequest } from '../src/data/ranker'

const cases: [string, { hood?: string; where?: string; n?: number }][] = [
  ['Role tranquilo pra 2 pessoas no Tatuapé com cerveja barata', { where: 'Tatuapé', n: 2 }],
  ['bar perto da estação tatuapé', { where: 'estacao tatuape' }],
  ['boteco no itaim paulista', { where: 'Itaim Paulista' }],
  ['jantar no itaim bibi', { hood: 'Itaim' }],
  ['balada em guarulhos', { where: 'Guarulhos' }],
  ['bar em são miguel paulista', { where: 'São Miguel Paulista' }],
  ['bar perto da estação são miguel paulista', { where: 'estacao sao miguel paulista' }],
  ['quero um lugar saudável pra comer', {}],
  ['role na saude', { where: 'Saúde' }],
  ['bar na vila madalena', { hood: 'Vila Madalena' }],
  ['happy hour na paulista', { hood: 'Consolação' }],
  ['bar perto de mim', {}],
  ['rolê na mooca', { hood: 'Mooca' }],
  ['bar com musica ao vivo na zona leste', { where: 'Zona Leste' }],
  ['jantar a dois', { n: 2 }],
  ['pedi duas pessoas no bar', { n: 2 }],
]
let fail = 0
for (const [text, exp] of cases) {
  const r = parseRequest(text)
  try {
    assert.equal(r.hood, exp.hood, 'hood')
    assert.equal(r.where, exp.where, 'where')
    if (exp.n) assert.equal(r.groupSize, exp.n, 'grupo')
    console.log('ok  ', text)
  } catch (e) { fail++; console.log('ERRO', text, '→', (e as Error).message, { hood: r.hood, where: r.where, n: r.groupSize }) }
}
if (fail) { console.log(`${fail} falha(s)`); process.exit(1) }
