// Banco com a interface do node:sqlite (DatabaseSync): prepare(sql).get/all/run e exec.
//   ROLE_DB=sqlite (padrão, PC): node:sqlite em <dataDir>/role.db
//   ROLE_DB=pg (AWS): Postgres via ponte síncrona (bridge.mjs), com o SQL traduzido por sqlpg.mjs
import { join } from 'node:path'
import { callSync } from './bridge.mjs'
import { toPg } from './sqlpg.mjs'

export const dbKind = (process.env.ROLE_DB ?? 'sqlite') === 'pg' ? 'pg' : 'sqlite'

export function openDb(dataDir) {
  if (dbKind === 'sqlite') {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    return new DatabaseSync(join(dataDir, 'role.db'))
  }
  // várias Lambdas podem subir juntas e rodar as migrações do api.mjs ao mesmo tempo: trava de sessão até
  // releaseMigrationLock() (a conexão cair também solta)
  callSync('get', ['SELECT pg_advisory_lock(7262001)', []])
  const norm = (args) => args.map((a) => (typeof a === 'bigint' ? Number(a) : a === undefined ? null : a))
  return {
    kind: 'pg',
    prepare(sql) {
      const q = toPg(sql)
      return {
        get: (...a) => callSync('get', [q, norm(a)]) ?? undefined,
        all: (...a) => callSync('all', [q, norm(a)]),
        run: (...a) => callSync('run', [q, norm(a)]),
      }
    },
    exec(sql) {
      // node:sqlite aceita vários comandos num exec; o pg também (protocolo simples, sem parâmetros)
      const q = toPg(sql)
      if (q.replace(/[\s;]/g, '')) callSync('exec', [q])
    },
    close() {},
  }
}

export function releaseMigrationLock() {
  if (dbKind === 'pg') callSync('get', ['SELECT pg_advisory_unlock(7262001)', []])
}
