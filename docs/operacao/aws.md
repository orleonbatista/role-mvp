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

## Histórico do ambiente `test`

- 05/12 03:00: `destroy` com snapshot final `role-test-final-20261205`.
- 05/12 13:14: `apply` restaurando o snapshot (`-var restore_snapshot_id=role-test-final-20261205`): banco volta
  com os dados; **fotos não** (o bucket de mídia é recriado vazio; reimportar com o dump do PC). Endereço novo:
  `https://dzacfh7xoiyv3.cloudfront.net` (o domínio do CloudFront muda a cada recriação: atualizar
  `config/llm.json` e liberar o domínio na chave do Places e no cliente OAuth do Google).

## Backend (Lambda da API)

App: `https://dzacfh7xoiyv3.cloudfront.net/` (publicado pelo job `aws` do [`pages.yml`](../../.github/workflows/pages.yml)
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

Cota de execuções simultâneas da conta: 10. O pedido de 1000 (04/12) foi negado em 07/12: a AWS reavalia com mais
histórico de uso. Enquanto isso:

- **Sem reserva por função**: a AWS exige 100 livres na conta. O `plan` falha se `api_reserved_concurrency` +
  `ai_reserved_concurrency` passar de cota − 100 (`terraform_data.lambda_concurrency_guard`).
- **Semáforo da IA** (`apps/api/lambda-ai/semaphore.mjs`): no máximo `ai_max_inflight` (3) chamadas de IA ao mesmo
  tempo, com lease de 50 s em itens `SEM#ai`/`slot#N` no DynamoDB. Acima disso a IA responde 429 `ai_busy` com
  `Retry-After: 3`, e o site tenta de novo uma vez. Se o DynamoDB falhar, a chamada segue sem semáforo.
- **Tick** com 2 retentativas (até 240 s), para um throttle não perder a rotina.
- **Alarmes** `role-test-lambda-concorrencia` (≥ 8 simultâneas em 3 de 5 min) e `role-test-lambda-throttles`
  (qualquer throttle em 5 min), no tópico de alertas.
- **Pedir de novo** quando houver semanas de uso real com o alarme de concorrência disparando: pedir 200 (o menor
  valor que libera reserva por função) e anexar o gráfico de `ConcurrentExecutions`.

O freio zera a concorrência; um `apply` durante o freio devolve os valores reservados.

## Segredos

Parameter Store, SecureString, em `/role/test/secrets/*`: `gemini_api_key`, `google_places_api_key` (Groq e
OpenRouter vazios). Fora do Terraform: sobrevivem ao destroy e não vão pro estado. Para trocar: secrets do
GitHub + `action=secrets`, ou upload temporário via link pré-assinado (o caminho usado em 04/12).

## Google Maps Platform: teto mensal no servidor + cota diária folgada

**Teto (o que garante o grátis):** antes de cada chamada paga ao Google, o app reserva em
`POST /api/google/reserve {sku}`; a API soma no mês (tabela `google_usage`, mês do Brasil) e recusa acima de 90%
do grátis daquele SKU. Recusou → o app não chama o Google e segue com curados/OSM. Servidor fora do ar → também
não chama (o teto vale mais que a busca). Uso do mês: `GET /api/google/usage`.

| SKU (`sku`) | Onde | Grátis/mês | Teto (90%) |
|---|---|---|---|
| `text_pro` | busca básica e "Indicar/Sugerir" (campos Pro, sem preço/nota) | 5.000 | 4.500 |
| `text_ent_atm` | busca rica do pedido (nota, horário, cerveja, música…) | 1.000 | 900 |
| `details_ent_atm` | ficha ao vivo (avaliações, o que serve) | 1.000 | 900 |
| `photo` | fotos do Google nos cards | 1.000 | 900 |
| `static` | mapa das opções | 10.000 | 9.000 |
| — | achar place_id ("IDs only") e mapa embutido | sem custo | — |

**Cota diária no Google Cloud (só contra abuso da chave, dobrada em 04/12):** busca 300, fotos 60, detalhes 60,
proximidade 30, autocompletar 300, mapa estático 322. Um dia movimentado pode gastar mais; o mês fecha no grátis.
Risco residual: alguém usando a chave do site direto (restrita aos nossos domínios) gasta sem passar pelo teto;
a cota diária limita esse estrago. Fechamento total: chamadas ao Google pelo servidor, com a chave fora do site.

## Problemas comuns

| Sintoma | Causa | Saída |
|---|---|---|
| `AccessDenied ... service control policy` | região fora de `us-east-2` | usar Ohio ou liberar na SCP da conta de gerenciamento |
| Job verde mas nada mudou | era o `plan` | conferir `action` no payload |
| `DBName role cannot be used` | `role` é reservado no Postgres | banco se chama `roleapp` |
| Alarme `rds-creditos-cpu` | o t4g (modo unlimited) cobrou crédito de CPU excedente na última hora | ver `CPUUtilization` e conexões do RDS; se for carga normal, subir a classe |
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

## CI/CD (05/12)

- **CI** (`.github/workflows/ci.yml`), em todo push e PR: web (tipos, `npm run test:unit`, build) e api (Postgres 16
  em container: sobe o servidor, `test/pg-static.mjs`, `test/smoke.mjs`). Push na main que muda `apps/api`,
  `packages/shared` ou `infra` e passou → dispara o `infra` com `apply` do stack de teste (pula se o ambiente
  estiver fora do ar, pra não recriar o que foi destruído de propósito).
- **Deploy** (`pages.yml`): GitHub Pages (legado) e CloudFront/S3; sem cancelar no meio.
- **E2E** (`e2e.yml`) depois de cada deploy e todo dia; **Auditoria** sob demanda; ambos no CloudFront (endereço do
  `config/llm.json`).
- **Monitor** a cada 15 min em `/gw/api/health`, no site e em `/gw/health` (IA); **Dependabot** semanal. Painel de saúde: [painel.md](painel.md).
- Rodar local: `cd apps/api && ROLE_DB=pg DB_HOST=127.0.0.1 DB_NAME=roleapp DB_USER=role_app DB_PASSWORD=dev DB_SSL=off node server.mjs`
  e, em outro terminal, `npm run test:pg` e `node test/smoke.mjs http://127.0.0.1:8787`.
