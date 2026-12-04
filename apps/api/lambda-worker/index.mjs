// Placeholder do worker: recebe do DynamoDB Streams só itens novos JOB#/EVT# (filtro no event source mapping).
// Hoje só registra; o port vai tratar Google Places, push (SNS) e jobs lentos de IA.
export async function handler(event) {
  const failures = []
  for (const r of event?.Records ?? []) {
    try {
      const img = r.dynamodb?.NewImage ?? {}
      console.log(JSON.stringify({ msg: 'item', pk: img.pk?.S, sk: img.sk?.S, kind: img.kind?.S }))
    } catch (e) {
      failures.push({ itemIdentifier: r.dynamodb?.SequenceNumber })
    }
  }
  return { batchItemFailures: failures }
}
