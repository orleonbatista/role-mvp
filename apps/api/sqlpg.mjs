// Tradutor SQLite -> Postgres para o SQL do api.mjs (que foi escrito para node:sqlite).
// Cobre o que o código usa: placeholders ?, INSERT OR IGNORE/REPLACE, pragma_table_info, tipos no DDL,
// GROUP_CONCAT, LIKE (case-insensitive no SQLite), aliases camelCase e PRAGMA.
// O dicionário de chaves primárias é aprendido dos CREATE TABLE que passam por aqui.

const PK = new Map() // tabela -> colunas da chave primária

/** aprende as chaves primárias dos CREATE TABLE (precisa delas pro INSERT OR REPLACE) */
export function learnSchema(sql) {
  for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)\s*\(([\s\S]*?)\);/gi)) {
    const [, table, body] = m
    const composite = body.match(/PRIMARY KEY\s*\(([^)]+)\)/i)
    if (composite) { PK.set(table, composite[1].split(',').map((c) => c.trim())); continue }
    const inline = body.match(/(?:^|[,(\s])(\w+)\s+\w+\s+PRIMARY KEY/i)
    if (inline) PK.set(table, [inline[1]])
  }
}
export const primaryKeys = PK

/** troca ? por $1..$n fora de strings entre aspas simples */
function numberPlaceholders(sql) {
  let out = '', n = 0, inStr = false
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]
    if (c === "'") { inStr = !inStr; out += c; continue }
    if (c === '?' && !inStr) { out += `$${++n}`; continue }
    out += c
  }
  return out
}

const cache = new Map()

export function toPg(sql) {
  const hit = cache.get(sql)
  if (hit) return hit
  let s = sql
  if (/CREATE TABLE/i.test(s)) learnSchema(s)
  s = s.replace(/^\s*PRAGMA[^;]*;?\s*$/gim, '')
  s = s.replace(/SELECT 1 FROM pragma_table_info\('(\w+)'\) WHERE name = '(\w+)'/g,
    "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = '$1' AND column_name = '$2'")
  if (/\b(CREATE TABLE|ALTER TABLE)\b/i.test(s)) {
    s = s.replace(/\bINTEGER\b/g, 'BIGINT').replace(/\bREAL\b/g, 'DOUBLE PRECISION')
  }
  s = s.replace(/\bADD COLUMN (?!IF NOT EXISTS)/gi, 'ADD COLUMN IF NOT EXISTS ') // migração idempotente
  s = s.replace(/GROUP_CONCAT\(([^()]+)\)/gi, "string_agg($1, ',')")
  s = s.replace(/\b(AS) ([a-z]+[A-Z]\w*)/g, '$1 "$2"')
  s = s.replace(/\bLIKE\b/g, 'ILIKE')

  const ignore = /^\s*INSERT OR IGNORE INTO/i.test(s)
  const replace = s.match(/^\s*INSERT OR REPLACE INTO (\w+)\s*\(([^)]+)\)/i)
  if (ignore) {
    s = s.replace(/INSERT OR IGNORE INTO/i, 'INSERT INTO').replace(/;\s*$/, '') + ' ON CONFLICT DO NOTHING'
  } else if (replace) {
    const [, table, colList] = replace
    const cols = colList.split(',').map((c) => c.trim())
    const pk = PK.get(table)
    if (!pk) throw new Error(`sqlpg: chave primária desconhecida para ${table}`)
    const upd = cols.filter((c) => !pk.includes(c))
    s = s.replace(/INSERT OR REPLACE INTO/i, 'INSERT INTO').replace(/;\s*$/, '') +
      ` ON CONFLICT (${pk.join(', ')}) ` + (upd.length ? `DO UPDATE SET ${upd.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}` : 'DO NOTHING')
  }
  s = numberPlaceholders(s)
  cache.set(sql, s)
  return s
}
