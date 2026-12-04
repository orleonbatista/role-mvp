// Placeholder da API até o port do llm-gateway/api.mjs (Fastify + @fastify/aws-lambda).
// Já prova o caminho de rede: CloudFront -> Function URL -> Lambda na VPC -> DynamoDB pelo endpoint de gateway.
// /api/health responde { ok, dynamo }. Invocar com { "action": "ping" } testa o Invoke vindo da Lambda de IA.
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb'

const ddb = new DynamoDBClient({})

const json = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) })

export async function handler(event) {
  // Invoke direto (de outra Lambda): sem HTTP
  if (event?.action) {
    if (event.action === 'ping') return { ok: true, from: 'api', env: process.env.ENV }
    return { ok: false, error: 'acao_desconhecida' }
  }
  const headers = event?.headers ?? {}
  if (headers['x-origin-verify'] !== process.env.ORIGIN_VERIFY) return json(403, { error: 'forbidden' })

  const path = event?.rawPath ?? '/'
  if (path === '/api/health') {
    let dynamo = false
    try {
      await ddb.send(new GetItemCommand({ TableName: process.env.TABLE, Key: { pk: { S: 'HEALTH' }, sk: { S: 'HEALTH' } } }))
      dynamo = true
    } catch (e) {
      console.error('dynamo', e.name)
    }
    return json(200, { ok: true, env: process.env.ENV, dynamo, at: Date.now() })
  }
  return json(404, { error: 'not_found', path })
}
