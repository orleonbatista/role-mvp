// Valida no Postgres (PREPARE, sem executar) todo SQL literal do api.mjs depois da tradução do sqlpg.mjs.
// Pega erro de sintaxe, coluna inexistente, GROUP BY incompleto, tipo incompatível. Rode com o schema já criado.
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { toPg } from '../sqlpg.mjs'

const src = readFileSync(new URL('../api.mjs', import.meta.url), 'utf8')
// aprende as PKs do schema (CREATE TABLE dentro dos db.exec)
for (const m of src.matchAll(/db\.exec\(`([\s\S]*?)`\)/g)) toPg(m[1])
const found = new Map()
for (const m of src.matchAll(/prepare\(\s*(`[\s\S]*?`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*\)/g)) {
  let s = m[1].slice(1, -1)
  if (m[1][0] === '`') s = s.replace(/\$\{[^}]*\}/g, '?')
  else s = s.replace(/\\'/g, "'")
  const line = src.slice(0, m.index).split('\n').length
  if (!found.has(s)) found.set(s, line)
}
const c = new pg.Client({ host: process.env.DB_HOST ?? '127.0.0.1', database: process.env.DB_NAME ?? 'roleapp', user: process.env.DB_USER ?? 'role_app', password: process.env.DB_PASSWORD ?? 'dev' })
await c.connect()
let ok = 0, fail = 0
for (const [s, line] of found) {
  let q
  try { q = toPg(s) } catch (e) { console.log(`L${line} TRADUÇÃO: ${e.message}`); fail++; continue }
  if (!q.trim()) continue
  try { await c.query(`PREPARE chk AS ${q}`); await c.query('DEALLOCATE chk'); ok++ }
  catch (e) { fail++; console.log(`L${line} ${e.message}\n   ${q.replace(/\s+/g, ' ').slice(0, 220)}`) }
}
console.log(`\n${ok} ok, ${fail} com erro, ${found.size} consultas distintas`)
await c.end()
process.exit(fail ? 1 : 0)
