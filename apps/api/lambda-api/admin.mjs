// Ações administrativas da Lambda da API, só por Invoke (precisa de lambda:InvokeFunction; nunca pela URL).
//   migrate: com a senha mestre (SSM), cria o usuário role_app que entra por IAM e dá a ele o schema public
//   import:  lê um dump do PC no S3 (JSON gzip: tabelas + fotos em base64) e grava no Postgres e no bucket de mídia
//   sql:     consulta só de leitura pra diagnóstico
import { gunzipSync } from 'node:zlib'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm'
import { Signer } from '@aws-sdk/rds-signer'
import pg from 'pg'

const ENV = process.env.ENV ?? 'test'
const base = () => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5432), database: process.env.DB_NAME, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 8000 })

async function master() {
  const ssm = new SSMClient({ useDualstackEndpoint: true })
  const p = await ssm.send(new GetParameterCommand({ Name: `/role/${ENV}/db/master_password`, WithDecryption: true }))
  const c = new pg.Client({ ...base(), user: process.env.DB_MASTER_USER ?? 'role_admin', password: p.Parameter.Value })
  await c.connect()
  return c
}
async function app() {
  const password = await new Signer({ hostname: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 5432), username: process.env.DB_USER, region: process.env.AWS_REGION }).getAuthToken()
  const c = new pg.Client({ ...base(), user: process.env.DB_USER, password })
  await c.connect()
  return c
}

export async function migrate() {
  const u = process.env.DB_USER
  if (!/^[a-z_][a-z0-9_]{1,30}$/.test(u)) return { ok: false, error: 'DB_USER inválido' }
  const c = await master()
  try {
    const exists = (await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [u])).rowCount > 0
    if (!exists) await c.query(`CREATE USER ${u}`)
    await c.query(`GRANT rds_iam TO ${u}`)
    await c.query(`GRANT CONNECT, TEMP ON DATABASE ${process.env.DB_NAME} TO ${u}`)
    await c.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${u}`)
    return { ok: true, created: !exists, user: u }
  } finally { await c.end() }
}

/** ev: { bucket, key } -> dump { tables: { nome: [linhas] }, files: [{ rel, b64 }] } */
export async function importDump(ev) {
  const bucket = ev.bucket ?? process.env.MEDIA_BUCKET
  if (!/^imports\/[\w.-]+\.json\.gz$/.test(String(ev.key))) return { ok: false, error: 'key deve ser imports/<nome>.json.gz' }
  const s3 = new S3Client({})
  const o = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: ev.key }))
  const dump = JSON.parse(gunzipSync(Buffer.from(await o.Body.transformToByteArray())).toString('utf8'))
  // o schema já existe: index.mjs faz o bootstrap (que carrega o api.mjs) antes de chamar esta função
  const c = await app()
  const out = { ok: true, tables: {}, files: 0, errors: [] }
  try {
    const cols = new Map()
    for (const r of (await c.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()")).rows) {
      if (!cols.has(r.table_name)) cols.set(r.table_name, new Set())
      cols.get(r.table_name).add(r.column_name)
    }
    await c.query('BEGIN')
    for (const [table, rows] of Object.entries(dump.tables ?? {})) {
      const have = cols.get(table)
      if (!have) { out.errors.push(`tabela ausente: ${table}`); continue }
      let n = 0
      for (const row of rows) {
        const keys = Object.keys(row).filter((k) => have.has(k))
        if (!keys.length) continue
        const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) ON CONFLICT DO NOTHING`
        const r = await c.query(sql, keys.map((k) => row[k]))
        n += r.rowCount
      }
      out.tables[table] = `${n}/${rows.length}`
    }
    await c.query('COMMIT')
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    return { ok: false, error: e.message, partial: out }
  } finally { await c.end() }
  const prefix = process.env.ROLE_MEDIA_PREFIX ?? 'data/'
  for (const f of dump.files ?? []) {
    if (!/^(photos|placephotos|avatars)\/[\w./-]+\.jpg$/.test(f.rel) || f.rel.includes('..')) { out.errors.push(`arquivo ignorado: ${f.rel}`); continue }
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: prefix + f.rel, Body: Buffer.from(f.b64, 'base64'), ContentType: 'image/jpeg' }))
    out.files++
  }
  return out
}

export async function sql(ev) {
  const q = String(ev.q ?? '')
  if (!/^\s*(SELECT|WITH)\b/i.test(q) || /;\s*\S/.test(q)) return { ok: false, error: 'só SELECT único' }
  const c = await app()
  try {
    await c.query('BEGIN READ ONLY')
    const r = await c.query(q)
    await c.query('ROLLBACK')
    return { ok: true, rows: r.rows.slice(0, 200), count: r.rowCount }
  } finally { await c.end() }
}
