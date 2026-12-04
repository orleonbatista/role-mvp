// Ponte síncrona: o api.mjs foi escrito para o node:sqlite (chamadas síncronas). Na AWS o banco é Postgres e as
// fotos ficam no S3, ambos assíncronos. A ponte roda o cliente num worker thread e bloqueia a thread principal com
// Atomics.wait até a resposta: na Lambda cada contêiner atende uma requisição por vez, então bloquear é aceitável
// e evita reescrever 292 consultas como async.
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads'

let worker, port
const TIMEOUT_MS = Number(process.env.BRIDGE_TIMEOUT_MS ?? 25_000)

function start() {
  if (worker) return
  const ch = new MessageChannel()
  port = ch.port1
  worker = new Worker(new URL('./bridge-worker.mjs', import.meta.url), {
    workerData: { port: ch.port2, env: process.env },
    transferList: [ch.port2],
  })
  worker.unref()
  port.unref?.()
}

/** chama op no worker e espera a resposta de forma síncrona */
export function callSync(op, args) {
  start()
  const sab = new SharedArrayBuffer(4)
  const flag = new Int32Array(sab)
  port.postMessage({ op, args, sab })
  const r = Atomics.wait(flag, 0, 0, TIMEOUT_MS)
  if (r === 'timed-out') throw new Error(`bridge: ${op} passou de ${TIMEOUT_MS} ms`)
  const msg = receiveMessageOnPort(port)
  if (!msg) throw new Error(`bridge: ${op} sem resposta`)
  const { ok, result, error } = msg.message
  if (!ok) {
    const e = new Error(error.message)
    e.code = error.code
    throw e
  }
  return result
}
