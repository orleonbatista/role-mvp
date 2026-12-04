// Empacota as Lambdas: dist/lambda-api/{index.mjs, bridge-worker.mjs} e dist/lambda-ai/index.mjs. O worker fica ao lado porque a ponte
// o carrega por new URL('./bridge-worker.mjs', import.meta.url).
import { build } from 'esbuild'
import { rmSync } from 'node:fs'

const common = {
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
}
for (const d of ['dist/lambda-api', 'dist/lambda-ai']) rmSync(d, { recursive: true, force: true })
await build({ ...common, outdir: 'dist/lambda-api', entryPoints: { index: 'lambda-api/index.mjs', 'bridge-worker': 'bridge-worker.mjs' } })
// IA: sem pg nem ponte (não toca no banco)
await build({ ...common, outdir: 'dist/lambda-ai', entryPoints: { index: 'lambda-ai/index.mjs' } })
