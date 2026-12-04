// Freio de custo: recebe SNS (orçamento a 100% ou alarme crítico) e zera a concorrência
// de toda Lambda do projeto com a tag kill=true. O site cai pra página de manutenção do S3.
// Para religar: `make freio-off` (remove a concorrência reservada).
import { ResourceGroupsTaggingAPIClient, GetResourcesCommand } from '@aws-sdk/client-resource-groups-tagging-api'
import { LambdaClient, PutFunctionConcurrencyCommand, DeleteFunctionConcurrencyCommand } from '@aws-sdk/client-lambda'
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns'

const tagging = new ResourceGroupsTaggingAPIClient({})
const lambda = new LambdaClient({})
const sns = new SNSClient({})

async function killable() {
  const arns = []
  let token
  do {
    const r = await tagging.send(new GetResourcesCommand({
      ResourceTypeFilters: ['lambda:function'],
      TagFilters: [{ Key: 'project', Values: [process.env.PROJECT] }, { Key: 'kill', Values: ['true'] }],
      PaginationToken: token,
    }))
    for (const m of r.ResourceTagMappingList ?? []) arns.push(m.ResourceARN)
    token = r.PaginationToken
  } while (token)
  return arns
}

export async function handler(event) {
  // { "action": "off" } invocado à mão religa tudo
  const off = event?.action === 'off'
  const fns = await killable()
  const done = []
  for (const arn of fns) {
    try {
      if (off) await lambda.send(new DeleteFunctionConcurrencyCommand({ FunctionName: arn }))
      else await lambda.send(new PutFunctionConcurrencyCommand({ FunctionName: arn, ReservedConcurrentExecutions: 0 }))
      done.push(arn.split(':').pop())
    } catch (e) {
      console.error('falha', arn, e.name, e.message)
    }
  }
  const msg = off ? `Freio desligado: ${done.join(', ') || 'nada'}` : `Freio acionado: concorrência 0 em ${done.join(', ') || 'nada'}`
  console.log(msg)
  if (!off) {
    await sns.send(new PublishCommand({ TopicArn: process.env.ALERTS_TOPIC, Subject: `[${process.env.PROJECT}] freio de custo acionado`, Message: msg }))
  }
  return { ok: true, functions: done }
}
