# Operação na AWS

## Pipeline

Tudo passa pelo workflow [`infra.yml`](../../.github/workflows/infra.yml), autenticado na AWS por OIDC (papel
`role-deploy`, sem chave guardada). Disparo por `repository_dispatch`:

```bash
gh api -X POST repos/orleonbatista/role-mvp/dispatches --input - <<'EOF'
{"event_type":"infra","client_payload":{"stack":"test","action":"plan","ref":"main"}}
EOF
```

| `stack` | `action` | Efeito |
|---|---|---|
| `bootstrap` | `plan` / `apply` | estado, OIDC, orçamentos, anomalia, freio |
| `test` | `plan` / `apply` / `destroy` / `output` | ambiente inteiro |
| qualquer | `secrets` | copia secrets do GitHub (`GEMINI_API_KEY`…) pro Parameter Store |

`extra` aceita `-var nome=valor` (ex.: `-var final_snapshot_name=role-test-final-20261204` no destroy,
`-var restore_snapshot_id=…` no apply). PR que mexe em `infra/`, `apps/api/` ou `packages/shared/` roda plan.

**Resultado:** o status fica nos check-runs do commit; o log completo em
`s3://role-tfstate-160767497099/ci/latest-<stack>.log` (e um por execução).

## Segredos

Parameter Store, SecureString, em `/role/test/secrets/*`: `gemini_api_key`, `google_places_api_key` (Groq e
OpenRouter vazios). Fora do Terraform: sobrevivem ao destroy e não vão pro estado. Para trocar: secrets do
GitHub + `action=secrets`, ou upload temporário via link pré-assinado (o caminho usado em 04/12).

## Custo

| Camada | Gatilho | Ação |
|---|---|---|
| Orçamento da conta | US$ 15/mês, consumo real sem crédito: 1º centavo, 50%, previsão 100% | e-mail |
| Orçamento da conta | 100% real | **freio** + Deny no papel de deploy |
| Orçamentos por serviço | 80% de cada | e-mail |
| Anomalia | impacto ≥ US$ 1 | e-mail |
| Uso (CloudWatch) | Lambda > 25 mil/dia por função; logs > 130 MB/dia; DynamoDB > 70%; DLQ; RDS CPU, disco e crédito | e-mail |
| Uso crítico | um dia de Lambda em 1 h | **freio** |

O freio zera a concorrência das Lambdas com tag `kill=true` (CloudFront mostra a página de manutenção). Religar:
invocar `role-freio` com `{"action":"off"}`. Plano Free: a conta fecha quando os créditos acabam (US$ 180 em
04/12) ou em 04/06/2027.

## Problemas comuns

| Sintoma | Causa | Saída |
|---|---|---|
| `AccessDenied ... service control policy` | região fora de `us-east-2` | usar Ohio ou liberar na SCP da conta de gerenciamento |
| Job verde mas nada mudou | era o `plan` | conferir `action` no payload |
| `DBName role cannot be used` | `role` é reservado no Postgres | banco se chama `roleapp` |
| Alarme `rds-creditos-cpu` logo após criar | t4g nasce sem saldo de CPU | some sozinho em algumas horas |
| `api.github.com/.../actions` 403 daqui | proxy do ambiente do Claude bloqueia a API de Actions | usar `dispatches` e check-runs |
