# Due diligence 3 · 05/12/2026 (revisada com concorrentes)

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
| Sem CSP | Google Maps/Places, login Google, TikTok e Spotify em iframe exigem uma lista grande de origens; um erro ali quebra o app | Implementar em modo report-only primeiro (11/12: `Content-Security-Policy-Report-Only` no CloudFront; falta ler o console da auditoria e trocar para bloqueio) |
| Uma conta e um ambiente (teste) | Não há produção separada; os dados do Google em teste não seguem a regra de produção | Decisão de lançamento |
| iOS: link do WhatsApp sempre abre no Safari | O iOS não deixa app instalado pela web capturar link | App nativo |

## Mercado e concorrentes

Detalhe em [concorrentes-2026-12.md](concorrentes-2026-12.md). Resumo:

- **Posição (corrigida):** o **Platoo** já faz pedido em texto livre com refino, votação da turma por link sem app
  (sim/talvez/não), reserva e busca por prato no cardápio, com base em BH e presença em SP e RJ (6.000+ casas, 1.500+
  com cardápio). O diferencial do rolê. passa a ser **social e de curadoria**: curadores com nível e moderação,
  avaliação que vira curadoria, a turma mexendo na votação ("pedir outra coisa", sugestões) e o pós-decisão (presença,
  conta, fotos, quem leva o quê, arte de Story).
- **Editorial:** Rolêduca (SP, curadoria de uma influenciadora, "Pergunte à Viduca", trilhas, cardápio da semana),
  produto-vitrine da agência de conteúdo Nada Nunca: força em voz e texto, não em tecnologia nem em grupo.
- **Ameaças:** Platoo em SP com cardápio e reserva e entregas semanais; mensageiros com planejamento embutido
  (Snapchat, set/2026); iFood entrando em reservas e na Tagme (jun/2026).
- **Notas de produto que o rolê. ainda não tem e os concorrentes mostram que funcionam:** seleção semanal editorial,
  trilhas por ocasião, aberto agora + check-in, ranking pessoal e compatibilidade de gosto, disponibilidade da turma,
  reserva com um toque.

## Backlog novo (vindo da análise de concorrentes)

Ordem por impacto no ciclo (pedido → votação → fechar → avaliar) e por esforço. **Depende de** em branco = posso
fazer agora.

| # | Feature | Inspirado em | Por que importa pro rolê. | Esforço | Depende de |
|---|---|---|---|---|---|
| N1 | **Rolês da semana:** seleção semanal feita pelos curadores (nível alto), na Home e num link pra mandar no grupo | Rolêduca (cardápio da semana), newsletter | Dá motivo pra abrir o app sem ter pedido; vira conteúdo pro Story | P | ✅ 05/12: Home + `/semana` (curador escolhe na ficha, até 3/semana) |
| N2 | **Trilhas por ocasião** com nome de gente ("date que não gosta de conversar", "quando não é você que paga", "só vou tomar uma"): atalhos que viram pedido pronto | Rolêduca, Vippo | Encurta o primeiro pedido; reaproveita a IA e a curadoria | P | ✅ 05/12: Home → `/novo?t=`; lista em `config/trilhas.json` |
| N3 | **Quando todo mundo pode:** cada pessoa marca os dias livres da semana no link; a votação sugere o horário que mais gente pode | Howbout, Partiful (enquete de data) | Hoje a turma vota só nos horários que a autora pôs | M | ✅ 05/12: dias livres na votação; autora põe o melhor dia nos horários |
| N4 | **Compatibilidade de gosto da turma:** a IA pesa o gosto de quem já votou (estilos e avaliações) ao sugerir e no "pedir outra coisa"; selo "combina com 4 de 5" | Beli (Match Score) | Recomendação de grupo de verdade, não da autora só | M | ✅ 05/12: "combina com X de Y" no card (estilos do perfil, anônimo) |
| N5 | **Aberto agora perto de mim + "estou aqui":** lista do que está aberto num raio curto e check-in por localização que valida a avaliação ("foi mesmo") | Rolêduca (navegando), Onde | Combate avaliação falsa; dá uso espontâneo | M | ✅ 05/12: `/agora` + check-in por GPS (200 m) + "esteve lá" nas avaliações |
| N6 | **Este ou aquele?:** ranking pessoal por comparação entre lugares que a pessoa avaliou; alimenta o gosto e o perfil | Beli | Gosto mais fino sem formulário; viciante | M | ✅ 05/12: `/comparar` (Elo no aparelho) entra no ranqueador |
| N7 | **Reservar com um toque** no rolê fechado: abre a reserva da casa (iFood Reservas, Tagme, TheFork, WhatsApp da casa) com data, hora e tamanho do grupo | iFood Reservas, Tagme, TheFork | Fecha o ciclo até a mesa; base pro lead de grupo pago | M | ✅ 05/12: "Reservar" no rolê fechado (WhatsApp/ligar/busca). Integração Tagme/TheFork: parceria |
| N8 | **Mural da casa pra grupos:** casa verificada vê pedidos de grupo do bairro (sem dados pessoais) e manda uma oferta que entra como opção marcada "oferta" | TheFork (descontos), iFood | Primeira receita: casa paga por lead de grupo | G | ✅ 05/12: mural + oferta (até 2 casas por votação; autora desliga). Falta piloto com casas |
| N9 | **Votação dentro do WhatsApp:** número do rolê. que entra no grupo, recebe o pedido e manda a enquete com as opções | Snapchat (eventos no mensageiro) | Defesa contra o mensageiro engolir o planejamento | G | ⏭ Conta WhatsApp Business (Meta) |
| N10 | **Ingressos de evento** (Sympla, Shotgun) com link de afiliado na ficha do evento | Partiful (ingressos), Sympla | Receita por evento | P | ✅ 05/12: parâmetros por domínio em `config/trilhas.json`. Falta o id de afiliado (programa) |
| N11 | **Trilha patrocinada por marca** (ex.: bebida), marcada como patrocinada, sem mexer no ranking orgânico | Hei App (Heineken) | Receita sem anúncio no meio da lista | M | ✅ 05/12: campo `patrocinio` na trilha (selo + casa fixa). Falta o comercial |
| N13 | **Voto de aprovação:** cada pessoa marca sim / talvez / não em todas as opções (em vez de um voto só); o placar mostra a que menos gente rejeita | Platoo | Consenso de grupo real: evita ganhar a opção que metade odeia | P | ✅ 05/12: "não topo" por opção; desempata o líder e a opção que a maioria rejeita não lidera |
| N14 | **Cardápio da casa:** a casa verificada manda a foto do cardápio, a IA extrai pratos e preços; o pedido passa a achar "onde tem omakase até R$ 150" | Platoo (busca no cardápio) | Fecha a maior vantagem do Platoo sem depender do Google | M | ✅ 05/12: foto → IA (Gemini visão) → itens; busca acha "tem X no cardápio". Faltam casas mandando |
| N15 | **Diário de rolês:** linha do tempo das saídas com fotos, notas e casas mais visitadas (já temos avaliações, fotos e votações) | Platoo (diário), Beli | Retenção e motivo pra avaliar | P | ✅ 05/12: `/diario` (rolês fechados, avaliações, check-ins) |
| N16 | **Motivo com voz:** o curador escreve o "por que ir" (2 linhas) e ele aparece no lugar do motivo da IA; Rolês da semana viram newsletter/canal | Rolêduca / Nada Nunca | Texto com personalidade é o que diferencia curadoria de lista | P | ✅ 05/12: "Da curadoria" na ficha e no card da votação (moderação por IA) |
| N17 | **Curador-âncora convidado:** voz conhecida (ex.: influenciadora de rolê) com selo próprio cuidando de um bairro ou trilha | Rolêduca | Audiência + credibilidade na largada da curadoria | P | ✅ 05/12: admin marca em `/testes`; selo + faixa na Home. Falta o acordo com a pessoa |
| N18 | **Pix no perfil e conta dividida entre amigos:** a pessoa cadastra a chave Pix no perfil (vale pra todo rolê, sem digitar de novo); no "dividir a conta", em vez de digitar quantas pessoas, marca quem foi entre os amigos ou os perfis da votação/turma, e cada um recebe o valor e o Pix de quem pagou | Pedido do Orleon (11/12) | Hoje a chave fica só no aparelho e a conta divide por um número; marcando as pessoas, dá pra cobrar cada uma e ver quem pagou | M | Nada de terceiros. Decidir quem vê a chave (só amigos/turma) e se ela fica no servidor (dado pessoal: entra no "apagar meus dados") |
| N12 | **Rolê com gente nova** (grupos pequenos por afinidade) | Timeleft, Confra | Crescimento fora da turma | G | ⏭ Verificação de identidade e moderação (fase C) |

**Status 05/12 (fim do dia):** tudo que não depende de terceiros foi implementado (coluna da direita). Plano original —
**Sugestão de próxima leva (só o que não depende de ninguém):** N13 (aprovação), N4 (compatibilidade de gosto), N3
(quando todo mundo pode) e N15 (diário). Reforçam o que é social, onde o rolê. está à frente do Platoo; N1 e N2
(semana e trilhas) vêm em seguida pra competir com o Rolêduca. N14 (cardápio) é a resposta à busca por prato do
Platoo, mas depende de casas mandarem o cardápio.

## Pipeline depois da revisão

```
push na main ─┬─ CI: web (tipos, testes, build) + api (Postgres: SQL, jornada) ──► deploy-api ──► infra apply (se o backend mudou)
              └─ Deploy (GitHub Pages + CloudFront/S3) ──► E2E no CloudFront
PR ───────────── CI + infra plan
a cada 15 min ── Monitor (/gw/api/health → issue se cair)
toda segunda ─── Dependabot (actions, web, api)
sob demanda ──── Auditoria (35 telas × 3 aparelhos)
```
