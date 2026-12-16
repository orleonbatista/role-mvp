# Painel de saúde e produto

Plano aprovado em 16/12/2026 (ADR 41). Fase 1 = saúde no CloudWatch; fase 2 = produto na página /painel do admin; fase 3 = 9 métricas próprias no CloudWatch.

## Saúde: onde olhar

- **Dashboard** `role-test-saude` (CloudWatch, us-east-2): alarmes, requisições/erros/p95 por Lambda, rotas mais
  usadas e mais lentas, 5xx por rota, partidas a frio, recusas do teto do Google, banco, DynamoDB, DLQ, volume de
  logs, CloudFront e custo estimado do mês. Tela cheia e atualização automática ficam no menu do próprio dashboard
  (dá pra deixar numa TV).
- **Consultas salvas** (Logs Insights > Consultas salvas, pasta `role-test`): `rotas-mais-lentas`,
  `erros-5xx-por-rota`, `partidas-a-frio`, `falhas-provedor-ia`, `google-recusas`, `erros-mais-comuns`.
- **Monitor** (GitHub Actions, a cada 15 min): API com banco, site no CloudFront e IA com provedor. Falhou 3 vezes
  seguidas, abre a issue "Servidor fora do ar" dizendo qual parte.

## Linha de acesso

As Lambdas de API e IA gravam uma linha por requisição (`apps/api/lambda-api/adapter.mjs`, `accessLog`). Com
`log_format = "JSON"`, o objeto fica em `message`:

```json
{"t":"req","fn":"api","route":"/api/requests/:id/vote","method":"POST","status":200,"ms":84,"cold":0}
```

`route` troca ids por `:id`. Não entra aparelho, IP, query nem texto. O REPORT da plataforma não aparece
(`system_log_level = "WARN"`), por isso a partida a frio vem de `cold`. Recusas do teto do Google gravam
`{"t":"google_cap","sku":...,"scope":"dia"|"mes"}`.

## Produto: /painel

Página só para admin (`isAdmin`: chave da curadoria ou papel admin). Lê `GET /api/painel?from=AAAA-MM-DD&to=AAAA-MM-DD`
(dias do Brasil, inclusivos; padrão: últimos 30 dias).

- **Filtros:** hoje, 7 dias, 30 dias, este mês, este ano ou intervalo de datas. Tudo fica na URL (`p`, `from`, `to`,
  `cmp`, `r`, `tv`), então um link abre a mesma visão.
- **Comparação:** cada número mostra a variação contra o período anterior de mesmo tamanho; a linha do anterior
  aparece tracejada no gráfico.
- **Atualização automática:** desligada, 1, 5 ou 15 min. No modo TV o padrão é 5 min.
- **Modo TV** (`?tv=1` ou o botão no topo): tela inteira 16:9, fontes que crescem com a tela, relógio e tela
  sempre acesa (Wake Lock) enquanto a aba estiver aberta.
- **Blocos:** 9 números do período (pessoas ativas, aparelhos novos, pedidos, votos, rolês fechados, avaliações,
  nota do feedback, erros no app, carregamento p75), série por dia (ou por hora quando o período é um dia), funil
  de pessoas, as metas de `docs/produto/metricas.md`, retenção semanal (8 coortes, semanas +1 a +4), origem,
  uso do Google contra o teto e curadoria.

### Como os números são guardados

- O tick (EventBridge, a cada 5 min) chama `painelDaily()`: agrega até 7 dias fechados que faltam em
  `metrics_daily (day, metric, dim, value)` e, depois que todos os dias antigos estão agregados, apaga eventos com
  mais de 180 dias (decisão D3). Os agregados ficam para sempre.
- O dia de hoje e os dois anteriores, se ainda não fechados, são calculados na hora a cada leitura.
- Pessoas distintas no período (ativos, funil, metas) vêm dos eventos brutos. Para períodos que passam de 180 dias
  a resposta traz `aproximado: true` e a página avisa.
- `/api/stats` (página /testes) agora agrega no banco em vez de ler a tabela de eventos inteira; com a limpeza,
  os contadores de lá passam a cobrir os últimos 180 dias.

### Testes automáticos fora das métricas

Os testes E2E e a auditoria rodam contra produção. Para não inflar o painel:

- O app manda `automated: true` no lote de `/api/track` quando o navegador é controlado por automação
  (`navigator.webdriver`). O servidor descarta o lote nesse caso, e também quando o navegador se anuncia headless
  ou quando o aparelho é de uma conta de teste (o @ começa com `e2e`, porque nasce do nome "E2E …").
- Pedidos, decisões e votos de contas de teste ficam fora das contagens diárias.
- O servidor guarda a hora do evento só se ela cair nos últimos 7 dias; fora disso usa a hora de chegada.
  Um evento com hora 1 (1970) fez a agregação começar em 1970 e deixou o painel zerado.
- Limpeza dos dados de teste que já entraram: ação `purgeTests` da Lambda da API, por Invoke. Sem `apply: true` só
  conta o que sairia. Apaga as contas `e2e…`, os aparelhos anônimos listados em `devices` (recusa a lista inteira se
  algum tiver conta de verdade), os pedidos dessas contas com tudo que pende deles, os agregados dos dias afetados e
  os anteriores a 2020, e depois reagrega.

## Métricas próprias no CloudWatch (fase 3)

`apps/api/emf.mjs` grava linhas no formato EMF (Embedded Metric Format) no stdout da Lambda; o CloudWatch as
transforma em métricas sem chamada de API. Só a dimensão `Env`, então são 9 métricas no total:

| Namespace | Métrica | Quando conta |
|---|---|---|
| Role/Saude | `Http5xx` | resposta 5xx da Lambda de API ou de IA |
| Role/Saude | `AiLatencyMs` | tempo de uma chamada à IA que deu certo, somando as tentativas |
| Role/Saude | `AiFallbacks` | um provedor de IA falhou e a chamada passou pro próximo (ou acabou) |
| Role/Saude | `AiFailures` | todos os provedores falharam |
| Role/Saude | `GoogleDenied` | pedido ao Google barrado pelo teto do mês ou do dia |
| Role/Produto | `PedidosCriados`, `Votos`, `RolesFechados`, `AparelhosAtivos` | uma vez por dia, quando o tick agrega o dia anterior (com a hora do fim daquele dia) |

O dashboard ganhou 3 widgets com elas (falhas, resposta da IA, produto por dia). Nenhum alarme novo: dá pra criar
um em cima delas depois, dentro dos 10 grátis.

## Custo

- Dashboard: 1 de 3 grátis, com ~30 métricas (limite grátis: 50 por dashboard).
- Consultas salvas: sem custo.
- Widgets de log e consultas: cada abertura varre os logs do período (Logs Insights, dentro dos 5 GB/mês grátis que
  dividem com a ingestão). Com 7 dias de retenção o volume é pequeno.
- Linha de acesso: ~150 bytes por requisição, abaixo do alarme de 130 MB/dia por log group.
- Nenhum alarme novo.
- Métricas próprias: 9 de 10 grátis. Passar de 10 custa US$ 0,30 por métrica por mês, então qualquer métrica ou
  dimensão nova precisa tirar outra.
- /painel: roda no Postgres e nas Lambdas que já existem. Uma leitura custa algumas consultas agregadas; o
  agregado diário é uma vez por dia. Sem recurso novo na AWS.

Desligar: `enable_dashboard = false` no módulo `observability`.
