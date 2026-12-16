# Painel de saúde e produto

Plano aprovado em 16/12/2026 (ADR 41). Fase 1 = saúde; a página de produto (/painel no admin) vem na fase 2.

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

## Custo

- Dashboard: 1 de 3 grátis, com ~30 métricas (limite grátis: 50 por dashboard).
- Consultas salvas: sem custo.
- Widgets de log e consultas: cada abertura varre os logs do período (Logs Insights, dentro dos 5 GB/mês grátis que
  dividem com a ingestão). Com 7 dias de retenção o volume é pequeno.
- Linha de acesso: ~150 bytes por requisição, abaixo do alarme de 130 MB/dia por log group.
- Nenhum alarme novo.

Desligar: `enable_dashboard = false` no módulo `observability`.
