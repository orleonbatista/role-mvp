// Semáforo da IA: no máximo AI_MAX_INFLIGHT chamadas de IA rodando ao mesmo tempo na conta.
// Por quê: a cota de Lambda em us-east-2 é 10 execuções simultâneas (aumento negado em 07/12) e reservar por
// função exige 100 livres na conta. Sem isto, chamadas de IA lentas (até ~25 s com fallback entre provedores)
// podem ocupar todas as vagas e a API de dados toma 429.
// Cada vaga é um item `SEM#ai` / `slot#N` com lease: se a Lambda morrer no meio, a vaga volta quando o lease vence.
// Falha aberta: se o DynamoDB der erro, a chamada segue (o semáforo protege a API, não pode derrubar a IA).
import { DynamoDBClient, UpdateItemCommand } from '@aws-sdk/client-dynamodb'

const PK = 'SEM#ai'

export function createSemaphore({ table, max, leaseMs = 50_000, client = new DynamoDBClient({}) }) {
  const enabled = Boolean(table) && max > 0
  const key = (i) => ({ pk: { S: PK }, sk: { S: `slot#${i}` } })

  /** Retorna a vaga ({ slot }) ou null se todas estiverem ocupadas. */
  async function acquire(owner) {
    if (!enabled) return { slot: -1 }
    const now = Date.now()
    const order = [...Array(max).keys()].sort(() => Math.random() - 0.5)
    for (const i of order) {
      try {
        await client.send(new UpdateItemCommand({
          TableName: table,
          Key: key(i),
          UpdateExpression: 'SET #u = :until, #o = :owner, #t = :ttl',
          ConditionExpression: 'attribute_not_exists(#u) OR #u < :now',
          ExpressionAttributeNames: { '#u': 'until', '#o': 'owner', '#t': 'ttl' },
          ExpressionAttributeValues: {
            ':until': { N: String(now + leaseMs) },
            ':owner': { S: owner },
            ':now': { N: String(now) },
            ':ttl': { N: String(Math.floor(now / 1000) + 86_400) },
          },
        }))
        return { slot: i }
      } catch (e) {
        if (e?.name === 'ConditionalCheckFailedException') continue
        console.warn(JSON.stringify({ msg: 'semaforo ia indisponivel, seguindo sem', err: e?.message }))
        return { slot: -1 }
      }
    }
    return null
  }

  async function release(held, owner) {
    if (!held || held.slot < 0) return
    try {
      await client.send(new UpdateItemCommand({
        TableName: table,
        Key: key(held.slot),
        UpdateExpression: 'REMOVE #u, #o',
        ConditionExpression: '#o = :owner',
        ExpressionAttributeNames: { '#u': 'until', '#o': 'owner' },
        ExpressionAttributeValues: { ':owner': { S: owner } },
      }))
    } catch (e) {
      // lease vencido e vaga já tomada por outra chamada: nada a devolver
      if (e?.name !== 'ConditionalCheckFailedException') console.warn(JSON.stringify({ msg: 'falha ao soltar vaga da ia', err: e?.message }))
    }
  }

  return { enabled, acquire, release }
}
