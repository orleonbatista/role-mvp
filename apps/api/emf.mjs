// Métricas próprias no CloudWatch pelo formato EMF (ADR 41, fase 3): uma linha JSON no stdout da Lambda vira métrica,
// sem chamada de API. Só a dimensão Env, fixa: 9 métricas no total, dentro das 10 grátis. Fora da Lambda não faz nada.
const ON = Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)
const ENV = process.env.ENV ?? 'test'
export const NAMES = {
  saude: ['Http5xx', 'AiLatencyMs', 'AiFailures', 'AiFallbacks', 'GoogleDenied'],
  produto: ['PedidosCriados', 'Votos', 'RolesFechados', 'AparelhosAtivos'],
}
const ALLOWED = new Set([...NAMES.saude, ...NAMES.produto])

/** grava valores numa linha EMF; ns 'saude' ou 'produto'. at = momento da medida (padrão: agora) */
export function emf(ns, values, { unit = 'Count', at = Date.now() } = {}) {
  if (!ON) return
  const metrics = Object.entries(values).filter(([k, v]) => ALLOWED.has(k) && Number.isFinite(v))
  if (!metrics.length) return
  const namespace = ns === 'produto' ? 'Role/Produto' : 'Role/Saude'
  // com log_format JSON, o EMF precisa sair cru no stdout (console.log embrulharia o objeto em "message")
  process.stdout.write(JSON.stringify({
    _aws: { Timestamp: at, CloudWatchMetrics: [{ Namespace: namespace, Dimensions: [['Env']], Metrics: metrics.map(([k]) => ({ Name: k, Unit: k.endsWith('Ms') ? 'Milliseconds' : unit })) }] },
    Env: ENV,
    ...Object.fromEntries(metrics),
  }) + '\n')
}
