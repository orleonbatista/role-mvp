# Arquitetura na AWS

Conta `160767497099` (plano Free, membro da organização do Orleon), região **`us-east-2`**: a SCP da
organização libera só Ohio. Tudo em Terraform ([`infra/`](../../infra/README.md)); design completo e
justificativas no [System Design v2](https://claude.ai/artifact/HenSkwPvQa6Lj7KCPWw573).

## Em uma frase

CloudFront na frente de tudo; a Lambda da API, dentro da VPC, roda **o mesmo backend do PC** (`apps/api`) com
Postgres (RDS, login IAM) e fotos no S3, e sai pra internet (IA, Google, push, CEP) por IPv6 através de um
Egress-only Internet Gateway, que é grátis. Sem NAT.

```
                    CloudFront  (dhobhlttkxyfi.cloudfront.net)
   /  (app)        /gw/{extract,ask,pick,summary,health}     /gw/*  e  /api/*             /m/*
   S3 site         Lambda IA (fora da VPC)                   Lambda API (VPC, dual-stack)  S3 mídia
                     ├─ Gemini / Groq / OpenRouter             ├─ RDS Postgres (login IAM)
                     └─ Invoke ─► API (aiContext) ───────────► ├─ S3 mídia, DynamoDB (gateway)
                                                               └─ IPv6 → EIGW → Google, push, CEP, SSM
   EventBridge Scheduler ─(5 min, "tick")─► Lambda API   (prazos de votação, limpeza do Google)
```

### Como o backend do PC roda na Lambda

| Peça | Arquivo | O que faz |
|---|---|---|
| Banco | `apps/api/db.mjs` | interface do `node:sqlite`; com `ROLE_DB=pg` usa Postgres |
| Ponte síncrona | `bridge.mjs` + `bridge-worker.mjs` | o `pg` roda num worker; a thread principal espera com `Atomics.wait`. Mantém as ~290 consultas síncronas do `api.mjs` sem reescrita (na Lambda cada contêiner atende uma requisição por vez) |
| Tradução de SQL | `sqlpg.mjs` | `?`→`$n`, `INSERT OR IGNORE/REPLACE`→`ON CONFLICT`, `pragma_table_info`→`information_schema`, tipos, `GROUP_CONCAT`, `LIKE`→`ILIKE`, aliases camelCase, `ADD COLUMN IF NOT EXISTS` |
| Fotos | `blob.mjs` | disco no PC; S3 (`data/<caminho>`) com cache em `/tmp` na AWS |
| Entrada | `lambda-api/index.mjs` | partida a frio: estado e chaves do SSM → `/tmp/data`; sobe o `server.mjs` em 127.0.0.1 e repassa cada evento da Function URL |
| IA separada | `ai.mjs` + `lambda-ai/index.mjs` | rotas de IA numa Lambda própria fora da VPC: 20 s de espera do provedor não ocupam vaga da API. Exemplos e textos do banco vêm por Invoke (`aiContext`) |
| Trabalho pós-resposta | `pending.mjs` | push e nota de foto: o handler espera a fila (até 8 s) antes de congelar |
| Migração concorrente | `pg_advisory_lock` | Lambdas que sobem juntas não rodam as migrações ao mesmo tempo |

Validação: `test/pg-static.mjs` prepara no Postgres todo SQL literal do `api.mjs` (268/268) e
`test/parity.mjs` roda a mesma jornada (~65 chamadas) contra SQLite, Postgres local e a AWS com resultado idêntico.

## Componentes

| Camada | Recurso | Observação |
|---|---|---|
| Rede | VPC `10.20.0.0/16` + /56 IPv6, 2 AZs, sub-redes public/app/data, endpoints de gateway S3 e DynamoDB, Egress-only IGW | NAT e flow logs atrás de chave; serviço só-IPv4 fica inalcançável sem NAT |
| Dados | RDS Postgres 16 `db.t4g.micro`, banco `roleapp`, login IAM | senha mestre write-only no SSM |
| Dados | DynamoDB `role-test-app` (5/5 provisionado, Streams, TTL) | placar, sessões, jobs, cache, rate limit |
| Dados | S3 de mídia, upload por URL pré-assinada | servido em `/m/*` |
| Compute | `role-test-api` (VPC, IPv6, 45 s), `role-test-ai`, `role-test-worker` | Node 22 arm64; cota da conta: 10 execuções simultâneas. A IA roda dentro da API; `role-test-ai` ficou opcional |
| Borda | CloudFront `E38GB2JWKW3FXH`, segredo `x-origin-verify` até as Function URLs | página de manutenção quando o freio age |
| Auth | Cognito Essentials `us-east-2_GVhmIp5od` | login Google atrás de chave |
| Custo | 11 orçamentos, anomalia, 19 alarmes, freio | ver [operação](../operacao/aws.md#custo) |

## Regras de projeto

1. **Sem NAT:** saída só por IPv6 (EIGW, grátis) e endpoints de gateway. Nada de fora entra na VPC.
2. **Banco sem senha na API:** token IAM do RDS (usuário `role_app`, criado pela ação `migrate`); chaves de IA e
   estado (chave da curadoria, sal dos apelidos, VAPID) lidos do Parameter Store na partida.
3. **Tudo destrutível:** `destroy` + `apply` recriam o ambiente; bootstrap (estado, OIDC, guarda de custo) fica.
   Os parâmetros de `/role/test/state` e `/role/test/secrets` ficam fora do Terraform e sobrevivem.
4. **Escala por chave, não redesenho:** NAT, Multi-AZ, réplica, modo do DynamoDB prontos; RDS Proxy, Fargate, WAF e domínio a escrever.
5. **Mesmo código no PC e na AWS:** sem `ROLE_DB`/`MEDIA_BUCKET`, o `apps/api` continua rodando no PC com SQLite e disco.
