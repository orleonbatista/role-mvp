# rolê. — documentação

App de rolês decididos em grupo: alguém descreve o que quer ("aniversário pra 14 sábado em Pinheiros,
até R$ 90"), a IA e a comunidade sugerem lugares, o grupo vota por um link e o rolê fecha.

## Produto

| Documento | Para que serve |
|---|---|
| [Visão](produto/visao.md) | Problema, proposta, público, princípios, o que não é |
| [Funcionalidades](produto/funcionalidades.md) | Inventário do que o MVP faz, por área |
| [Jornadas, passo a passo](produto/jornadas.md) | Jornadas com passos, dados de teste (E2E e API) e gaps |
| [Métricas](produto/metricas.md) | Eventos rastreados, funil, painel /testes |
| [Roadmap](produto/roadmap.md) | Fases, critérios de avanço e backlog |
| [Modelo de negócio](produto/modelo-de-negocio.md) | Mercado, receitas, custos, unit economics, riscos |

## Arquitetura

| Documento | Para que serve |
|---|---|
| [App (PWA)](arquitetura/app.md) | Stack, camadas, local-first, sincronização, links, IA, segurança |
| [AWS](arquitetura/aws.md) | Infra de nuvem: rede, dados, Lambdas, borda, custo, caminho pra 100 mil |
| [Google Places](arquitetura/google-places.md) | Custo por fase, armazenamento e campos usados |
| [Integrações e app nativo](arquitetura/integracoes-e-nativo.md) | Viabilidade, DoR e DoD de cada integração |

## Operação

| Documento | Para que serve |
|---|---|
| [AWS](operacao/aws.md) | Pipeline, plan/apply/destroy, segredos, alarmes e freio de custo, problemas comuns |
| [PC (legado)](operacao/pc-legado.md) | Servidor no PC com túnel: rodar local, publicar, curadoria, backup |

## Decisões

| Documento | Para que serve |
|---|---|
| [Registro de decisões](adr/registro.md) | Decisões técnicas e de produto, e por quê |

Estado atual (04/12/2026): PWA no GitHub Pages; backend no PC do Orleon (túnel Cloudflare) em transição para a
AWS (`us-east-2`, Lambda + RDS Postgres + DynamoDB, tudo em Terraform). Estrutura do repositório no
[README da raiz](../README.md#estrutura).
