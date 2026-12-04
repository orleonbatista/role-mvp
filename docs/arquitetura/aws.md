# Arquitetura na AWS

Conta `160767497099` (plano Free, membro da organização do Orleon), região **`us-east-2`**: a SCP da
organização libera só Ohio. Tudo em Terraform ([`infra/`](../../infra/README.md)); design completo e
justificativas no [System Design v2](https://claude.ai/artifact/HenSkwPvQa6Lj7KCPWw573).

## Em uma frase

CloudFront na frente de tudo; uma Lambda de API dentro da VPC fala só com RDS Postgres e, por endpoints de
gateway gratuitos, com DynamoDB e S3; o que precisa de internet (IA, Google Places, push, login Google) roda em
Lambdas fora da VPC, que chamam a API por Invoke. Sem NAT.

```
              CloudFront  (dhobhlttkxyfi.cloudfront.net)
   /           /api/*              /ai/*              /m/*
   S3 site     Lambda API (VPC)    Lambda IA          S3 mídia
                 │  IAM auth          │ Invoke → API
                 ├─ RDS Postgres      ├─ Gemini / Groq / OpenRouter
                 ├─ DynamoDB ◄─────── └─ Parameter Store (chaves)
                 └─ S3 mídia      Streams
                                    └─► Lambda worker (Places, push, jobs) ─► SNS
```

## Componentes

| Camada | Recurso | Observação |
|---|---|---|
| Rede | VPC `10.20.0.0/16`, 2 AZs, sub-redes public/app/data, endpoints de gateway S3 e DynamoDB | NAT e flow logs atrás de chave |
| Dados | RDS Postgres 16 `db.t4g.micro`, banco `roleapp`, login IAM | senha mestre write-only no SSM |
| Dados | DynamoDB `role-test-app` (5/5 provisionado, Streams, TTL) | placar, sessões, jobs, cache, rate limit |
| Dados | S3 de mídia, upload por URL pré-assinada | servido em `/m/*` |
| Compute | `role-test-api` (VPC), `role-test-ai`, `role-test-worker` | Node 22 arm64; cota da conta: 10 execuções simultâneas |
| Borda | CloudFront `E38GB2JWKW3FXH`, segredo `x-origin-verify` até as Function URLs | página de manutenção quando o freio age |
| Auth | Cognito Essentials `us-east-2_GVhmIp5od` | login Google atrás de chave |
| Custo | 11 orçamentos, anomalia, 19 alarmes, freio | ver [operação](../operacao/aws.md#custo) |

## Regras de projeto

1. **Sem NAT:** dentro da VPC só a API. De fora pra dentro por Invoke; de dentro pra fora só por evento no DynamoDB.
2. **Sem segredo na API:** banco por token IAM; chaves de terceiros só nas Lambdas de fora, lidas do Parameter Store.
3. **Tudo destrutível:** `destroy` + `apply` recriam o ambiente; bootstrap (estado, OIDC, guarda de custo) fica.
4. **Escala por chave, não redesenho:** NAT, Multi-AZ, réplica, modo do DynamoDB prontos; RDS Proxy, Fargate, WAF e domínio a escrever.
