// Placeholder da IA síncrona até o port do llm-gateway (/pick, /ask, /summary).
// /ai/health confere: segredos no Parameter Store (só conta, nunca mostra valor) e o Invoke da API (de fora pra dentro).
import { SSMClient, GetParametersByPathCommand } from '@aws-sdk/client-ssm'
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda'

const ssm = new SSMClient({})
const lambda = new LambdaClient({})
let secrets = null // cache em memória entre invocações

async function loadSecrets() {
  if (secrets) return secrets
  const out = {}
  let token
  do {
    const r = await ssm.send(new GetParametersByPathCommand({ Path: process.env.SECRETS_PATH, WithDecryption: true, NextToken: token }))
    for (const p of r.Parameters ?? []) out[p.Name.split('/').pop()] = p.Value
    token = r.NextToken
  } while (token)
  secrets = out
  return out
}

const json = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) })

export async function handler(event) {
  if ((event?.headers ?? {})['x-origin-verify'] !== process.env.ORIGIN_VERIFY) return json(403, { error: 'forbidden' })
  if (event?.rawPath === '/ai/health') {
    let keys = []
    let api = false
    try { keys = Object.keys(await loadSecrets()) } catch (e) { console.error('ssm', e.name) }
    try {
      const r = await lambda.send(new InvokeCommand({ FunctionName: process.env.API_FUNCTION, Payload: Buffer.from(JSON.stringify({ action: 'ping' })) }))
      api = JSON.parse(Buffer.from(r.Payload).toString()).ok === true
    } catch (e) { console.error('invoke', e.name) }
    return json(200, { ok: true, secrets: keys.length, providers: keys.filter((k) => /key$/.test(k)), api })
  }
  return json(404, { error: 'not_found' })
}
