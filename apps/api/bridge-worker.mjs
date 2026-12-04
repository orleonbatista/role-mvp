// Worker da ponte síncrona: Postgres (pg, login IAM ou senha) e S3. Recebe { op, args, sab } e responde no mesmo
// canal, depois acorda a thread principal pelo SharedArrayBuffer.
import { workerData } from 'node:worker_threads'
import pg from 'pg'

const env = workerData.env
const port = workerData.port

pg.types.setTypeParser(20, (v) => Number(v)) // int8 (COUNT, BIGINT) -> number, como no SQLite
pg.types.setTypeParser(1700, (v) => Number(v)) // numeric (SUM, AVG) -> number

let client = null
let s3 = null

async function token() {
  const { Signer } = await import('@aws-sdk/rds-signer')
  return new Signer({ hostname: env.DB_HOST, port: Number(env.DB_PORT ?? 5432), username: env.DB_USER, region: env.AWS_REGION }).getAuthToken()
}

async function db() {
  if (client) return client
  const password = env.DB_PASSWORD || (await token())
  const c = new pg.Client({
    host: env.DB_HOST, port: Number(env.DB_PORT ?? 5432), database: env.DB_NAME, user: env.DB_USER, password,
    // RDS exige TLS (rds.force_ssl=1). Sem verificar a cadeia: o tráfego fica dentro da VPC.
    ssl: env.DB_SSL === 'off' ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 8000, statement_timeout: 20000,
  })
  c.on('error', () => { client = null })
  await c.connect()
  client = c
  return c
}

async function query(sql, params) {
  try {
    return await (await db()).query(sql, params)
  } catch (e) {
    // conexão caiu (Lambda congelada, token vencido): reconecta uma vez
    if (/terminat|ECONNRESET|Connection|not queryable/i.test(e.message) && client) { try { await client.end() } catch { /* */ } client = null; return (await db()).query(sql, params) }
    throw e
  }
}

async function s3c() {
  if (s3) return s3
  const m = await import('@aws-sdk/client-s3')
  s3 = { c: new m.S3Client({}), m }
  return s3
}

const ops = {
  async all(sql, params) { return (await query(sql, params)).rows },
  async get(sql, params) { return (await query(sql, params)).rows[0] },
  async run(sql, params) { const r = await query(sql, params); return { changes: r.rowCount ?? 0, lastInsertRowid: undefined } },
  async exec(sql) { await query(sql); return true },
  async s3get(bucket, key) {
    const { c, m } = await s3c()
    try {
      const o = await c.send(new m.GetObjectCommand({ Bucket: bucket, Key: key }))
      return Buffer.from(await o.Body.transformToByteArray())
    } catch (e) { if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null; throw e }
  },
  async s3put(bucket, key, buf, type) { const { c, m } = await s3c(); await c.send(new m.PutObjectCommand({ Bucket: bucket, Key: key, Body: Buffer.from(buf), ContentType: type })); return true },
  async s3del(bucket, key) { const { c, m } = await s3c(); await c.send(new m.DeleteObjectCommand({ Bucket: bucket, Key: key })); return true },
}

port.on('message', async ({ op, args, sab }) => {
  let msg
  try {
    msg = { ok: true, result: await ops[op](...args) }
  } catch (e) {
    msg = { ok: false, error: { message: `${e.message}${e.position ? ` (pos ${e.position})` : ''}`, code: e.code } }
  }
  port.postMessage(msg)
  const flag = new Int32Array(sab)
  Atomics.store(flag, 0, 1)
  Atomics.notify(flag, 0)
})
