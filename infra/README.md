# rolê · infra AWS (Terraform)

Infra do zero para o teste com 10 usuários, em `us-east-2` (a SCP da organização libera só Ohio), dentro do free tier, pronta para destroy/apply e com caminho para 100 mil usuários por chaves. Design: [System Design v2](https://claude.ai/artifact/HenSkwPvQa6Lj7KCPWw573).

## O que sobe

| Camada | Recursos | Custo no teste |
| --- | --- | --- |
| Bootstrap (fica no `make down`) | Bucket do estado (lock nativo do S3), bucket de backups, papel de deploy via GitHub OIDC, guarda de custo | Always Free |
| Rede | VPC `10.20.0.0/16`, 2 AZs, sub-redes public/app/data, IGW, endpoints de gateway S3 e DynamoDB, SGs `api`→`db` | Grátis (sem NAT) |
| Dados | RDS Postgres 16 `db.t4g.micro` com autenticação IAM; DynamoDB tabela única 5/5 provisionado com Streams e TTL; S3 de mídia | RDS consome crédito; resto Always Free |
| API | Lambda arm64 na VPC, Function URL atrás do CloudFront | Always Free |
| IA e workers | Lambda de IA (síncrona) e worker (DynamoDB Streams) fora da VPC; DLQ no SQS | Always Free |
| Borda | CloudFront (`/`, `/api/*`, `/ai/*`, `/m/*`), S3 do site, página de manutenção | Always Free |
| Auth | Cognito Essentials, login com Google por chave | Grátis até 10 mil MAU |
| Alarmes | Uso de Lambda, logs, DynamoDB, DLQ, RDS | Always Free (10 alarmes) |

A regra que dispensa o NAT: dentro da VPC só a API, falando com RDS, DynamoDB e S3. Quem precisa de internet (IA, Places, push, login Google) roda fora e chama a API por Invoke. De dentro pra fora, só por evento no DynamoDB.

## Guarda de custo (4 camadas)

1. **Orçamentos**: conta US$ 30/mês sem descontar crédito (avisa no 1º centavo, 50%, previsão de 100%; 100% real aciona o freio) e um por serviço (alerta em 80%).
2. **Anomalia**: Cost Anomaly Detection por serviço, impacto ≥ US$ 1.
3. **Uso em minutos**: Lambda > 25 mil invocações/dia por função, logs > 130 MB/dia, DynamoDB > 70% da capacidade, DLQ, RDS (CPU, disco, crédito de CPU cobrado); fatura estimada > US$ 1 (us-east-1).
4. **Freio**: um dia de limite de Lambda em 1 hora, ou orçamento a 100%, zera a concorrência das Lambdas com `kill=true` (CloudFront mostra a página de manutenção) e aplica Deny no papel de deploy. `make freio-off` religa.

## Como roda (controle pelo chat)

- **Pré-requisitos criados pelo AWS MCP** (fora do Terraform e adotados pelo bootstrap via `import`): bucket `role-tfstate-160767497099`, provedor OIDC do GitHub, papel `role-deploy`, parâmetro `/role/bootstrap/alert_emails`.
- **Pipeline** `.github/workflows/infra.yml`: `repository_dispatch` tipo `infra` com `{stack, action, ref, extra}`; PR em `infra/` roda plan dos dois stacks. Sem aprovação manual.
- **Log** de cada execução em `s3://role-tfstate-160767497099/ci/` (`latest-<stack>.log`).
- **Chaves**: cadastrar nos secrets do repositório (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GOOGLE_PLACES_API_KEY`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`) e disparar `action=secrets`: o job grava no Parameter Store sem imprimir.

## Passo a passo manual (alternativa local)

### 1. Você (uma vez, fora do Terraform)
1. Criar a conta AWS nova escolhendo o **plano Free** (conta de teste descartável; a AWS não cobra e fecha a conta em 6 meses ou quando acabar o crédito).
2. MFA na conta root e parar de usar a root.
3. Ativar o IAM Identity Center e criar um usuário seu com `AdministratorAccess`; `aws configure sso` e `aws sso login`.
4. Billing → Preferências → ligar **"Receber alertas de faturamento"** (habilita a métrica de fatura estimada).
5. Conferir na lista de serviços do plano Free se RDS e Cost Anomaly Detection estão liberados.
6. Pedir aumento da cota de concorrência de Lambda se a conta vier com cota baixa (Service Quotas).
7. Instalar Terraform ≥ 1.11 e AWS CLI v2.

### 2. Bootstrap
```bash
cd infra
cp bootstrap/bootstrap.auto.tfvars.example bootstrap/bootstrap.auto.tfvars   # seu e-mail
make bootstrap        # cria e migra o estado pro S3
```
Confirme os e-mails de inscrição dos tópicos `role-alertas`, `role-freio` e `role-fatura`.

### 3. Chaves (pendente com você)
```bash
make secrets          # Gemini, Groq, OpenRouter, Places, OAuth Google, FCM, APNs
```
Vão para o Parameter Store em `/role/test/secrets/*` como SecureString, fora do Terraform (não entram no estado e sobrevivem ao destroy).

### 4. Subir (pendente com você)
```bash
make plan
make up               # no fim roda make health: CloudFront -> API (VPC) -> DynamoDB e IA -> Invoke da API
make web              # publica o front
```

### Derrubar e recriar
```bash
make down             # sem snapshot
make down KEEP=1      # snapshot final do RDS; mostra o comando de volta
make up RESTORE=role-test-final-AAAAMMDD-HHMM   # no pipeline: extra="-var restore_snapshot_id=..."
make nuke             # fim do teste: apaga tudo na conta (aws-nuke; preencha scripts/nuke.yaml)
```

## Armadilhas já resolvidas

| Trava | Como o código evita |
| --- | --- |
| Log group criado pela Lambda fica órfão | Todo log group declarado, retenção 7 dias |
| Secrets Manager prende o nome por 7–30 dias | Parameter Store SecureString |
| Senha do RDS no estado | `password_wo` + `value_wo` (Terraform 1.11), app entra por IAM |
| KMS próprio custa e demora a apagar | Só chaves gerenciadas pela AWS |
| Bucket com objetos não apaga | `force_destroy` quando `deletion_protection = false` |
| Domínio do Cognito único | Sufixo aleatório |
| ENIs de Lambda em VPC demoram no destroy | Só a API na VPC; timeout de delete 45 min |
| JWT do Cognito sem internet na VPC | JWKS buscado no apply e passado por variável de ambiente |
| DynamoDB sob demanda não é grátis | Provisionado 5/5 (Always Free cobre 25) |
| América do Sul fora das classes baratas do CloudFront | `PriceClass_All` |
| OAC de Lambda exige hash do corpo em POST | Cabeçalho secreto `x-origin-verify` entre CloudFront e Function URL |

## Caminho pra 100 mil

| Chave | Estado | Liga quando |
| --- | --- | --- |
| `enable_nat` | pronta | Algo dentro da VPC precisar de internet |
| `enable_flow_logs` | pronta | Investigação de rede |
| `rds_multi_az` | pronta | Primeiro pagante ou SLA |
| `rds_read_replica` | pronta | Leitura dominando a CPU |
| `dynamo_billing_mode` | pronta | Tráfego oscilando muito |
| `google_cache_ttl_days` | pronta | Produção: respeitar os termos do Google |
| `enable_rds_proxy` | a escrever | Conexões perto do limite |
| `enable_fargate_api` | a escrever | Lambda da API mais cara que 2 tarefas Fargate 24/7 + ALB |
| `enable_waf` / `enable_custom_domain` | a escrever | Abuso em votação aberta / apps nativos publicados |

## O que ainda falta (fora da infra)

- Port do `apps/api` (SQLite → Postgres, Fastify com `@fastify/aws-lambda`) para `lambda/api`, `lambda/ai` e `lambda/worker`; hoje são placeholders que só provam a rede.
- Migração de esquema (`make migrate`, invocando a API) e criação do usuário `role_app` com `GRANT rds_iam`.
- Plataformas do SNS para push (APNs/FCM) depois de `make secrets`.
