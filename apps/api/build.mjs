// Empacota a Lambda da API: dist/lambda-api/{index.mjs, bridge-worker.mjs}. O worker fica ao lado porque a ponte
// o carrega por new URL('./bridge-worker.mjs', import.meta.url).
import { build } from 'esbuild'
import { rmSync } from 'node:fs'

const out = 'dist/lambda-api'
rmSync(out, { recursive: true, force: true })
await build({
  entryPoints: { index: 'lambda-api/index.mjs', 'bridge-worker': 'bridge-worker.mjs' },
  outdir: out,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outExtension: { '.js': '.mjs' },
  external: ['pg-native'],
  minify: true,
  sourcemap: 'linked',
  legalComments: 'none',
  // dependências CommonJS (pg, SDK) usam require de módulos do Node
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: process.argv.includes('--log-level=warning') ? 'warning' : 'info',
})
