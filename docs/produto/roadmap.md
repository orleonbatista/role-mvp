# 07 · Roadmap

Baseado no **plano comprimido** (3 fases em vez de 5). A ideia é pular a fase "comunidade manual"
usando IA ancorada em catálogo, link que circula no WhatsApp e conteúdo automático para as redes.
Cada fase só avança quando os critérios da anterior forem cumpridos.

## Onde estamos
**Fase A, semana ~7 (27/11/2026).** O produto mínimo com IA está no ar para testes com amigos:

- loop completo: pedido → IA → votação por link → fechar → avaliar, com a autora montando a votação;
- camada social: @ único, amigos, feed, perfil, listas, ranking, turmas com chat e notificações;
- caixa de ferramentas fora de grupo; B2B das casas; curadoria com papéis;
- E2E diário no site publicado e monitor do servidor.

Próximo marco da fase A: teste com 3 turmas reais por 2 semanas medindo taxa de fechamento e retorno.

---

## Fase A · Produto mínimo com IA (agora → +4 semanas)
**Objetivo:** provar que um grupo real usa o link pra decidir, e que quem vota vira organizador.

| Item | Status |
|---|---|
| Loop pedido → votação → fechar → avaliar | ✅ |
| LLM local + regras ancoradas | ✅ |
| Story/WhatsApp com preview, pedir sugestões, perguntar à IA | ✅ |
| Divulgação de eventos (@, bio, convite) + envio com curadoria | ✅ |
| Backend compartilhado (placar ao vivo, sugestão direta, curadoria que publica, métricas globais) | ✅ |
| Encaixe 100% no celular (zoom do iOS, overflow) | ✅ |
| Google Places (New) com cotas diárias abaixo da cota grátis | ✅ |
| Sugerir **qualquer** lugar (busca no Google Maps) | ✅ |
| Organizador também buscar no Google ao montar o pedido | ⏭ |
| Túnel com URL fixa (Cloudflare named tunnel + domínio) ou backend gerenciado | ⏭ |
| Duas camadas: curado (visível) + base real OSM (reserva da IA, "sem curadoria") | ✅ |
| Fictício só no modo demo (desligado por padrão) | ✅ |
| Convite da IA quando falta curadoria + modo curador fundador (`/indicar`, `/fundador`) | ✅ |
| Região por GPS/CEP + base regional OSM no banco do PC; Google ao vivo na ficha | ✅ |
| Usuários, avaliações da comunidade e turmas no banco; login com Google; aviso de privacidade e "apagar meus dados" | ✅ |
| Busca só Google, IA na nuvem (Gemini), escolha da IA com motivo, avisos no celular, mapa, fotos, editar/apagar | ✅ |
| Hospedar gateway + banco fora do PC (Cloudflare Workers + D1 ou Fly.io) e prévia do WhatsApp por votação | ⏭ precisa de conta |
| **Recrutar 5 a 10 curadores fundadores e curar 50 lugares em 2 ou 3 bairros** | ⏭ agora |
| Rodada de teste com 3 a 5 grupos reais | ⏭ depois da curadoria inicial |

**Critérios para avançar** (ver [métricas](metricas.md)):

- ≥ 50% dos pedidos compartilhados;
- ≥ 3 votantes por votação;
- ≥ 40% das votações fecham;
- ≥ 10% dos votantes criam o próprio pedido;
- pelo menos 1 divulgador traz grupos.

## Fase B · Comunidade e receita (meses 2 a 6)
**Objetivo:** curadores reais como camada de qualidade e a primeira receita vinda das casas.

- **Login leve:** link mágico por e-mail ou OTP por WhatsApp. Resolve homônimos, fechar de outro
  aparelho e editar/apagar.
- **Backend gerenciado:** Supabase (Postgres + auth + realtime) ou Cloudflare Workers + D1. O app já
  conversa com uma API, então a troca é de endereço e de autenticação. Faz backup, tira a
  dependência do PC e permite placar em tempo real sem polling.
- **Notificações:** Web Push com "chegaram 3 votos", "Bia sugeriu X" e "fechou!".
- **Curadores por nicho:** reputação (indicação que deu "amei" vale pontos), selo e fila de pedidos
  do nicho.
- **Lado das casas:**
  - perfil verificado;
  - "responder pedidos de grupo" (aniversário, firma) como lead;
  - **piloto grátis por 4 semanas** com 10 a 20 casas, medindo lead → reserva, e só depois cobrar.
- **Afiliação:** ingressos (Sympla/Shotgun) e reservas, quando houver parceria.
- **Moderação:** denúncia, curadoria com mais de uma pessoa e regras públicas.

**Critérios para avançar:**

- casas pagando de forma recorrente;
- retenção de 30 dias dos organizadores ≥ 25%;
- custo de infraestrutura coberto pela receita.

## Fase C · Escala (6 meses em diante)
- **Novas cidades:** catálogo semeado por IA + Places, um curador-âncora local e viajantes como ponte.
  Cada cidade precisa se pagar em 6 meses; se não, recua (lição da Timeleft).
- **App nativo:** Share to Instagram Stories nativo (sem sticker manual), push confiável e widgets.
- **Pacotes de grupo** negociados com margem (aniversário, firma) e **assinatura** para organizadores
  frequentes (benefícios em casas parceiras).
- **SaaS e dados para casas:** "o que o público do seu bairro pede e não encontra".
- **Parcerias com banco e cartão** (benefícios de dining/rolê). A Infatuation foi comprada pela JPMorgan
  por esse motivo.
- **Rolê com gente nova:** só com verificação de identidade e moderação.
- **Captação:** só aqui, se as métricas por cidade se sustentarem.

---

## Pendências em 05/12/2026 (estado real do código)

O backend saiu do PC (AWS: Lambda + Postgres + S3 + CloudFront), Web Push, editar/apagar, níveis de curador e
convite com lista de presença já estão no ar. O que falta:

| # | Item | Depende de |
|---|---|---|
| 1 | Recrutar 5–10 curadores fundadores e curar 50 lugares em 2–3 bairros | Pessoas (Orleon) |
| 2 | Rodada de teste com 3–5 grupos reais + leitura das métricas | Item 1 |
| 3 | Domínio próprio (link curto, preview do WhatsApp com marca, captura de link pelo app instalado) | Comprar domínio |
| 4 | Concorrência reservada das Lambdas | Aumento de cota da AWS (case 179638877900623) |
| 5 | Fallback de IA Groq/OpenRouter | Chaves criadas pelo Orleon |
| 6 | Login leve (link mágico/OTP) além do Google | Provedor de e-mail/SMS (conta) |
| 7 | Painel da casa: responder pedidos de grupo como lead; reserva em grupo de verdade (hoje é fake door) | Item 2 (validar demanda) |
| 8 | Cadastro rico pela IA: coberto pelo resumo da IA na ficha (ao vivo); guardar rascunho derivado do Google esbarra na regra de produção | Decisão sobre dados do Google |
| 9 | ✅ Custo do Google por SKU no `/testes` (05/12) | — |
| 10 | ✅ Sugestões perto de quem cura no `/indicar`; foto casa/comunidade antes do Google (05/12). Falta o Instagram da casa | Instagram: app da Meta |
| 11 | ✅ Threads/X/Telegram, TikTok na ficha e no `/indicar`, grupo do WhatsApp e trilha do Spotify na turma (05/12) | — |
| 12 | Integrações com conta: Google Wallet, Apple Wallet, Splitwise, Reels | Contas de emissor/desenvolvedor (Orleon) |
| 13 | App nativo (compartilhar para o app, check-in, widgets, Story com adesivo…) | Contas Apple/Google Play |
| 14 | Teste em iPhone físico (notch, Uber/Waze/.ics) | Aparelho |
| 15 | ✅ Denúncia com peso por confiança + IA na 1ª denúncia; `/regras` (05/12) | — |
| 16 | Stack de produção separada da de teste (lá o Google só pode guardar place_id e lat/lng) | Decisão de lançamento |
| 17 | Votação no WhatsApp (N9) | Conta WhatsApp Business (Meta) |
| 18 | Rolê com gente nova (N12) | Verificação de identidade e moderação |
| 19 | Piloto do mural da casa (N8) e do cardápio (N14) com 10 casas | Casas verificadas |
| 20 | Id de afiliado nos ingressos (N10) e trilha patrocinada vendida (N11) | Programas de afiliado / comercial |
| 21 | Curadores-âncora (N17): convite e acordo | Pessoas |

Due diligence de 05/12: [due-diligence-2026-12-05.md](due-diligence-2026-12-05.md) · concorrentes: [concorrentes-2026-12.md](concorrentes-2026-12.md) · backlog novo (N1–N17) na due diligence: tudo que não depende de terceiros está feito (05/12).

## Backlog priorizado (histórico, até 27/11)

| # | Item | Fase | Esforço |
|---|---|---|---|
| 1 | Google Places também no fluxo do organizador (pedido e resultados) | A | M |
| 2 | Teste com grupos reais + leitura das métricas globais | A | P |
| 3 | URL fixa do túnel (named tunnel) para não editar o `llm.json` | A | P |
| 4 | Web Push (votos, sugestões, fechou) | B | M |
| 5 | Login leve + migração do backend para Supabase/D1 | B | G |
| 6 | Painel da casa (responder pedidos de grupo) | B | G |
| 7 | Editar e apagar pedido e evento | B | P |
| 8 | Reputação de curadores por nicho | B | M |
| 9 | Cadastro rico pela IA: ao se cadastrar, enriquecer os 20–30 lugares da base mais próximos e no gosto da pessoa (OSM + site do lugar + foto Mapillary), com descrição e tags pela IA, marcado "rascunho da IA" até alguém confirmar; foto da comunidade ao indicar (análise de vibe com modelo de visão); fotos no PC agora e no Cloudflare R2 depois. Nada do Google é guardado além do `place_id` | B | G |
