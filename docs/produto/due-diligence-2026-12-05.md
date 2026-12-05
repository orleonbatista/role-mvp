# Due diligence 3 · 05/12/2026

Terceira rodada, agora com o backend na AWS (CloudFront + Lambda + Postgres + S3). Cobre CI/CD, a auditoria
de telas em 3 aparelhos, segurança, custo e o que ficou pendente. A anterior (27/11) está em
[jornadas](jornadas.md#achados-da-due-diligence-2-2711-que-mudaram-as-jornadas).

## Como foi feita

- **Auditoria de telas** (`apps/web/auditoria`, workflow "Auditoria"): 35 telas em iPhone 13 (WebKit), Android 360 px
  e iPhone SE 320 px, contra o site publicado. Mede tempo, estouro de largura, botões sem nome, alvos de toque,
  texto pequeno, contraste e erros de console. Rodada 3 vezes até zerar os achados reais.
- **CI/CD**: leitura de todos os workflows e dos scripts, e execução de cada um depois das mudanças.
- **Backend**: SQL do `api.mjs` compilado no Postgres (305 consultas), jornada de 66 chamadas + convite, métricas
  da Lambda no CloudWatch.
- **Segurança**: `npm audit` (web e api), cabeçalhos HTTP do CloudFront, segredos no bundle e no repositório.

## Achados e o que foi feito

| # | Achado | Gravidade | Situação |
|---|---|---|---|
| 1 | Mudança no backend só ia pra AWS com disparo manual do `infra` | Alta | ✅ CI dispara o apply sozinho quando `apps/api`, `packages/shared` ou `infra` mudam e os testes passam (não recria ambiente destruído) |
| 2 | Nenhum teste antes do deploy (só o build do site) | Alta | ✅ Workflow `CI`: tipos, testes das regras do pedido, build; API num Postgres de verdade (SQL + jornada, falha em 5xx) |
| 3 | E2E, auditoria e monitor apontavam pro GitHub Pages e falavam do PC | Média | ✅ Todos no CloudFront; monitor sem referência ao PC |
| 4 | Deploy do site podia ser cancelado no meio do `s3 sync --delete` | Média | ✅ Sem cancelamento no grupo `pages` |
| 5 | Prévia do WhatsApp (og:url/og:image) e a prévia dinâmica do servidor apontavam pro GitHub Pages | Média | ✅ Build da AWS usa a própria origem; link de votação passa por `/gw/og/r/:id` (título com as opções) e volta pro CloudFront |
| 6 | Site sem cabeçalhos de segurança | Média | ✅ HSTS 2 anos, nosniff, referrer, frame só da mesma origem, Permissions-Policy (sem CSP: ver pendências) |
| 7 | App chamava o OpenStreetMap mesmo com o Google respondendo; `overpass-api.de` dava erro de CORS | Baixa | ✅ OSM só quando o Google está indisponível; espelhos primeiro |
| 8 | `/api/admin/check` respondia 401 pra todo mundo ao abrir o perfil (erro no console) | Baixa | ✅ 200 com `ok:false` |
| 9 | Tela com muitas leituras em paralelo podia tomar 429 | Média | ✅ Máximo de 4 chamadas simultâneas por aparelho + nova tentativa em 429 de concorrência |
| 10 | Alvos de toque menores que 32 px (links de texto, filtros do ranking) | Baixa | ✅ Área ampliada (`.hit`) e filtros com 36 px |
| 11 | ~330 "falhas de contraste" | — | Falso positivo da própria auditoria (Tailwind 4 usa `oklch()`); corrigida a leitura de cor. Sobraram 3, de chips em transição |
| 12 | Dependências | — | 0 vulnerabilidades (web e api); Dependabot semanal agrupado |
| 13 | Segredos | — | Nenhum no bundle além da chave do Places (restrita por domínio, esperado); `.env` só com valores públicos |

## Tempos medidos (site publicado)

| Tela | iPhone 13 | Android 360 | 320 px | Antes (27/11) |
|---|---|---|---|---|
| Abertura (frio) | 3,2–3,6 s | 2,8–2,9 s | 2,8 s | 4,5–6,3 s |
| Início depois do cadastro | 1,1–1,2 s | 1,1 s | 1,1 s | 1,0–1,1 s |
| Resultados do pedido (IA + Google) | 5,8–7,8 s | 6,2 s | 6,3–6,4 s | 4,5–6,5 s |
| Votação pelo link | 2,1 s | 2,0–2,4 s | 2,1 s | 4,4–4,6 s |
| Busca rápida | 2,1–2,3 s | 2,0–2,5 s | 2,3–2,5 s | — |

Resultados ficaram ~1 s mais lentos: a extração agora devolve o local (com cidade) e o geocode roda antes da busca.

## Riscos que continuam

| Risco | Por quê | Depende de |
|---|---|---|
| Concorrência da Lambda: 10 execuções simultâneas na conta | Pico de uso (ex.: link num grupo grande) pode enfileirar; o app agora suaviza, mas não resolve | Aumento de cota (case 179638877900623) |
| Limite por aparelho (400 leituras/min) por contêiner da Lambda | Navegação muito rápida (só vista na auditoria sintética) toma 429 por alguns segundos | Nada; ajustar se aparecer em uso real |
| Sem CSP | Google Maps/Places, login Google, TikTok e Spotify em iframe exigem uma lista grande de origens; um erro ali quebra o app | Implementar em modo report-only primeiro |
| Uma conta e um ambiente (teste) | Não há produção separada; os dados do Google em teste não seguem a regra de produção | Decisão de lançamento |
| iOS: link do WhatsApp sempre abre no Safari | O iOS não deixa app instalado pela web capturar link | App nativo |

## Pipeline depois da revisão

```
push na main ─┬─ CI: web (tipos, testes, build) + api (Postgres: SQL, jornada) ──► deploy-api ──► infra apply (se o backend mudou)
              └─ Deploy (GitHub Pages + CloudFront/S3) ──► E2E no CloudFront
PR ───────────── CI + infra plan
a cada 15 min ── Monitor (/gw/api/health → issue se cair)
toda segunda ─── Dependabot (actions, web, api)
sob demanda ──── Auditoria (35 telas × 3 aparelhos)
```
