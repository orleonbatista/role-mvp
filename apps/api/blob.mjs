// Arquivos binários (fotos, avatares). Caminho relativo tipo "photos/<req>/<id>.jpg".
//   sem ROLE_MEDIA_BUCKET (PC): disco em <dataDir>/<rel>
//   com ROLE_MEDIA_BUCKET (AWS): S3 em s3://<bucket>/<prefix><rel>, com cache em /tmp para servir por arquivo
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { callSync } from './bridge.mjs'

const BUCKET = process.env.ROLE_MEDIA_BUCKET || ''
const PREFIX = process.env.ROLE_MEDIA_PREFIX ?? 'data/'
const CACHE = process.env.ROLE_BLOB_CACHE ?? '/tmp/blob'

export const blobRemote = Boolean(BUCKET)

export function makeBlob(dataDir) {
  const local = (rel) => join(BUCKET ? CACHE : dataDir, rel)
  const save = (rel, buf) => { const f = local(rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, buf); return f }
  return {
    put(rel, buf) {
      if (BUCKET) callSync('s3put', [BUCKET, PREFIX + rel, buf, 'image/jpeg'])
      save(rel, buf)
    },
    del(rel) {
      try { rmSync(local(rel), { force: true }) } catch { /* já foi */ }
      if (BUCKET) { try { callSync('s3del', [BUCKET, PREFIX + rel]) } catch { /* já foi */ } }
    },
    /** caminho local do arquivo (baixa do S3 se preciso) ou null */
    file(rel) {
      const f = local(rel)
      if (existsSync(f)) return f
      if (!BUCKET) return null
      const buf = callSync('s3get', [BUCKET, PREFIX + rel])
      return buf ? save(rel, Buffer.from(buf)) : null
    },
  }
}
