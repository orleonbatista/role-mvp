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

## Backend (Lambda da API)

App: `https://dhobhlttkxyfi.cloudfront.net/` (publicado pelo job `aws` do [`pages.yml`](../../.github/workflows/pages.yml)
a cada push na `main`; usa a API na mesma origem, `/gw`). O GitHub Pages continua no ar apontando pro mesmo
backend ([`config/llm.json`](../../config/llm.json)). O CI monta
o pacote (`apps/api`: `npm ci && node build.mjs` → `dist/lambda-api`) antes do terraform.

Ações por Invoke (só com IAM; a Function URL não as aceita):

| Payload | Efeito |
|---|---|
| `{"action":"migrate"}` | com a senha mestre do SSM, cria `role_app` (login IAM) e dá o schema `public`. Rodar depois de um `apply` do zero |
| `{"action":"import","key":"imports/<nome>.json.gz"}` | importa um dump do PC (tabelas + fotos) do bucket de mídia; `ON CONFLICT DO NOTHING` |
| `{"action":"tick"}` | prazos de votação e limpeza dos dados do Google (o Scheduler chama a cada 5 min) |
| `{"action":"sql","q":"SELECT …"}` | consulta só de leitura pra diagnóstico |

Estado do backend em `/role/test/state/*` (SecureString): `admin_key`, `pseudo_salt`, `admins`, `vapid` — os
mesmos do PC, então apelidos, chave da curadoria e inscrições de push continuam valendo. Sem eles a Lambda gera
valores efêmeros e avisa no log.

**Migração do PC (feita em 04/12):** `apps/api/data/export-dump.mjs` no PC gera o dump e envia por link
pré-assinado → `import` → objeto apagado. Resultado: 34 tabelas, 100% das linhas, 5 fotos.

**Recriar do zero:** `apply` → `migrate` → (opcional) `import` → conferir `GET /gw/health` e `/gw/api/health`.

### Concorrência

Cota de execuções simultâneas da conta: 10 (pedido de aumento para 1000 aberto em 04/12, Service Quotas).
Quando subir, reservar por função em `test.tfvars`: `api_reserved_concurrency` e `ai_reserved_concurrency`
(a AWS exige 100 livres na conta, por isso não dá com 10). O freio zera a concorrência; um `apply` durante o
freio devolve os valores reservados.

## Segredos

Parameter Store, SecureString, em `/role/test/secrets/*`: `gemini_api_key`, `google_places_api_key` (Groq e
OpenRouter vazios). Fora do Terraform: sobrevivem ao destroy e não vão pro estado. Para trocar: secrets do
GitHub + `action=secrets`, ou upload temporário via link pré-assinado (o caminho usado em 04/12).

## Google Maps Platform (cotas = teto do gratuito)

Projeto `role-mvp`. O Google só limita por dia; o gratuito é por mês e por SKU. Teto diário = grátis do mês ÷ 31,
contando o SKU mais caro que cada método pode cair (04/12):

| Método | Por dia | SKU de pior caso | Grátis/mês |
|---|---|---|---|
| Places `SearchTextRequest` | 32 | Text Search Enterprise + Atmosphere (campos de bar/música/horário) | 1.000 |
| Places `GetPhotoMediaRequest` | 32 | Place Details Photos | 1.000 |
| Places `GetPlaceRequest` | 32 | Place Details Enterprise + Atmosphere (avaliações, "serve") | 1.000 |
| Places `SearchNearbyRequest` | 30 | Nearby Enterprise + Atmosphere | 1.000 |
| Places `AutocompletePlacesRequest` | 300 | Autocomplete (Essentials) | 10.000 |
| Maps Static (sem assinatura) | 322 | Static Maps (Essentials) | 10.000 |
| Maps Embed | sem limite | grátis | — |

Busca e fotos ficam curtas (~10–15 pedidos de rolê por dia no app todo). Para folga sem perder o teto: buscas
básicas com campos Pro (5.000/mês) e chamadas ao Google por um proxy na API com contador mensal por SKU.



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
| `password authentication failed for user "role_admin"` | senha mestre do SSM diferente da do RDS | gerar nova (Secrets Manager `GetRandomPassword`), `ModifyDBInstance` + `PutParameter` com o mesmo valor |
| `password authentication failed for user "role_app"` | `migrate` ainda não rodou | invocar `{"action":"migrate"}` |
| `column ... already exists` na partida | duas Lambdas migrando juntas (antes da trava) | já resolvido: `pg_advisory_lock` + `ADD COLUMN IF NOT EXISTS` |
| App ainda fala com o PC | endereço em cache no aparelho (até 6 h) ou `start-role.ps1` republicou o túnel no `config/llm.json` | desligar a tarefa `role-gateway` no PC |
| App no CloudFront: `/gw/api/*` 403 `{"error":"origin"}` | Lambda quente desde antes de `site_origin` existir no SSM | reciclar: qualquer `UpdateFunctionConfiguration` (ex.: mudar a descrição) na API e na IA |
| App no CloudFront: "Não achei lugares", login Google some | domínio novo fora da chave do Places / cliente OAuth | já incluído em 04/12 (chave `role-web-places` e cliente `role-web-login`); domínio novo exige repetir |
| App no CloudFront: `/gw/api/*` 403 em GET | GET da mesma origem não manda `Origin` | já resolvido: API e IA aceitam `Sec-Fetch-Site: same-origin` |
| CloudFront mostra "Infra no ar. Rode make web" | apply regravou o placeholder do `index.html` | já resolvido (`ignore_changes = all`); republicar: qualquer push na `main` |
| Fotos do Google com 429 | cota diária de fotos do Places estourada (E2E repetidos) | volta no dia seguinte; ajustar a cota no Google Cloud se for uso real |
| IA cai com `gemini 503 high demand` | pico no Gemini e sem provedor reserva | pôr chave do Groq/OpenRouter em `/role/test/secrets/` |
| `api.github.com/.../actions` 403 daqui | proxy do ambiente do Claude bloqueia a API de Actions | usar `dispatches` e check-runs |
