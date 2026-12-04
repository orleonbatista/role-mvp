# rolê · Integrações com outros apps e app nativo — DoR e DoD

1º de dezembro de 2026 · Orleon. Versão viva (editável e comentável): https://claude.ai/artifact/MWLw75ZrLahq23Q3sPh39A

## Contexto e como ler

O rolê não reimplementa o que outros apps já fazem bem: ele leva o lugar, a data e a turma até eles. Este documento lista cada integração possível com sua viabilidade, o que precisa estar pronto para começar (DoR) e o que precisa estar verdade para considerar entregue (DoD).

| Selo | Significado |
| --- | --- |
| Entregue | Já está no app publicado |
| PWA já | Viável hoje, grátis, sem conta nova |
| PWA + conta | Viável, mas precisa de cadastro, chave ou custo do Orleon |
| Nativo | Só com app Swift (iOS) e Kotlin (Android) |
| Não viável | Bloqueado pela plataforma ou sem API pública |

### DoR padrão (vale para todas)

- [ ] Problema do usuário escrito em uma frase e jornada onde a feature aparece definida
- [ ] Contrato do app externo confirmado na documentação oficial (formato do link, campos, limites) e anotado aqui
- [ ] Contas, chaves e custos aprovados pelo Orleon; segredos só em arquivo ignorado pelo git ou secret do GitHub
- [ ] Dados do Google e de terceiros: o que é guardado e por quanto tempo definido (regra atual: Google só place_id e lat/lng)
- [ ] Evento de métrica definido no track()
- [ ] Caso sem internet, sem servidor (PC desligado) e sem o app externo instalado definido

### DoD padrão (vale para todas)

- [ ] Funciona no iPhone (Safari e atalho da tela inicial) e no Android (Chrome)
- [ ] Abre o app externo quando instalado e cai na versão web quando não está
- [ ] Nada de segredo no bundle público nem no repositório; nada de dado do Google guardado além do permitido
- [ ] tsc e build sem erro; E2E (jornadas no site publicado) verde
- [ ] Evento de métrica chegando no painel
- [ ] Texto da interface em pt-BR, acessível (rótulos, foco, toque de 44 px)
- [ ] Servidor atualizado no PC quando a feature mexe no gateway (cópia, node --check, reinício, /api/health)
- [ ] Backlog e este documento atualizados

## Já entregue: Abrir em outros apps

No ar desde 01/12 (commit cd4b02d e seguinte): botões **Como ir** e **Salvar data** no rolê decidido e **Como chegar** na ficha do lugar (`src/features/OpenIn.tsx`).

| App | Como conecta | Precisa do servidor |
| --- | --- | --- |
| Uber | Link universal com destino (lat/lng, nome, endereço) | Não |
| Waze | waze.com/ul com coordenadas ou endereço | Não |
| Google Maps | Rota de carro/a pé e de transporte público (travelmode=transit) | Não |
| Apple Maps | maps.apple.com com destino | Não |
| Google Agenda | Link de evento com data, endereço e link do rolê | Não |
| Calendário do iPhone / Outlook | Arquivo .ics gerado em /ics, lembrete 2 h antes, nada guardado | Sim |
| WhatsApp Eventos | Copia nome, data, endereço e link e abre wa.me/settings/events-home | Não |

**DoD pendente:**

- [ ] server.mjs com a rota /ics copiado pro PC e reiniciado (PC estava fora do ar em 01/12)
- [ ] E2E verde de novo (falhou só porque o servidor estava fora)
- [ ] Testado no iPhone: Uber, Waze e o .ics abrindo o Calendário

## PWA: viável já (grátis, sem conta)

Seis features cabem no app atual sem cadastro novo; a de maior impacto é colar um TikTok pra indicar lugar, porque traz lugares novos pro catálogo.

### 1. Postar o rolê no Threads e no X

Botão de compartilhar com texto e link já preenchidos, via web intents oficiais (threads.com/intent/post e x.com/intent/tweet).

**DoR**
- [ ] Definir em quais telas aparece (votação, rolê decidido, ficha, avaliação)
- [ ] Texto padrão por tela aprovado

**DoD**
- [ ] Abre o app do Threads/X quando instalado, a web quando não
- [ ] Texto e link chegam preenchidos e editáveis
- [ ] Evento share_threads / share_x registrado

### 2. Compartilhar no Telegram

Mesmo fluxo do WhatsApp, via link de compartilhamento do Telegram com URL e texto.

**DoR**
- [ ] Lista de telas igual à do item 1

**DoD**
- [ ] Link da votação chega clicável no chat escolhido
- [ ] Evento share_telegram registrado

### 3. Vídeos do TikTok na ficha do lugar

Curador ou quem avalia cola o link de um TikTok sobre o lugar; o vídeo toca embutido na ficha. Usa o endpoint público de oEmbed (tiktok.com/oembed), sem login. A TikTok marcou o Embed Videos como "será descontinuado" e recomenda o Embed Player para integrações novas.

**DoR**
- [ ] Decidido: usar o Embed Player (iframe tiktok.com/player/v1/<id>), não o oEmbed legado
- [ ] Regra de moderação do link (só tiktok.com, um vídeo por pessoa por lugar, denúncia)
- [ ] Tabela no servidor: place_id, url, device, status, at

**DoD**
- [ ] Link inválido ou vídeo removido some sem quebrar a ficha
- [ ] Vídeo só carrega quando aparece na tela (lazy)
- [ ] Denunciar remove da ficha até revisão
- [ ] Evento tiktok_attached / tiktok_played

### 4. Colar link do TikTok pra indicar um lugar

Viu um bar num vídeo? Cola o link no Indicar; o servidor lê título e autor no oEmbed, a IA extrai o nome do lugar e o bairro, e a busca de lugares acha no mapa. A pessoa confirma antes de curar.

**DoR**
- [ ] Prompt de extração (nome, bairro, tipo) com exemplos reais de legendas
- [ ] Fluxo quando a IA não acha lugar (cai na busca manual com o texto sugerido)
- [ ] Limite por aparelho por dia definido

**DoD**
- [ ] 8 de 10 links de teste com lugar citado na legenda resolvem o lugar certo
- [ ] Sempre pede confirmação antes de curar
- [ ] Funciona com PC fora: mostra "busque pelo nome" sem erro
- [ ] O vídeo de origem vira o item 3 automaticamente se a pessoa quiser

### 5. Grupo do WhatsApp na turma

Admin cola o convite do grupo (chat.whatsapp.com/…) e a turma ganha o botão "Abrir grupo da turma".

**DoR**
- [ ] Só admins podem colar, trocar e remover
- [ ] Validar formato do link (só chat.whatsapp.com)

**DoD**
- [ ] Botão visível só para membros da turma
- [ ] Link nunca aparece em página pública nem no ranking
- [ ] Evento turma_whatsapp_open

### 6. Trilha do rolê (Spotify embutido)

Colar o link de uma playlist e ela toca embutida na votação ou na ficha. Só o player de incorporação, sem login nem Web API.

**DoR**
- [ ] Onde a trilha vive: no rolê (criador) e/ou no lugar (curador)
- [ ] Validar link (open.spotify.com/playlist|album|track)

**DoD**
- [ ] Player carrega só quando aparece na tela
- [ ] Sem Spotify instalado, toca prévia ou abre a web
- [ ] Evento spotify_attached

## PWA: viável com conta do Orleon

Quatro features funcionam no app atual, mas dependem de uma conta, chave ou custo que só o Orleon pode criar e aprovar.

### 7. Cartão do rolê no Google Wallet

Cartão genérico com nome do rolê, data, lugar e QR que abre a votação, salvo por um link pay.google.com/gp/v/save/<JWT assinado>.

**DoR**
- [ ] Orleon cria a conta de emissor no Google Wallet e uma conta de serviço no Google Cloud
- [ ] Chave da conta de serviço guardada só no PC (data/, ignorado pelo git)
- [ ] Layout do cartão aprovado; definido se começa em modo demo (só usuários de teste) ou pede aprovação de publicação

**DoD**
- [ ] JWT assinado no servidor; a chave nunca vai pro app
- [ ] Cartão atualiza se o horário ou o lugar mudar
- [ ] Fora do modo demo: qualquer conta Google consegue salvar
- [ ] Evento wallet_google_saved

### 8. Cartão do rolê no Apple Wallet

Mesmo cartão em .pkpass, com aviso na tela bloqueada perto do lugar.

**DoR**
- [ ] Orleon assina o Apple Developer Program (US$ 99/ano) e cria o Pass Type ID e o certificado
- [ ] Certificado guardado só no PC

**DoD**
- [ ] .pkpass assinado no servidor abre direto no Wallet pelo Safari
- [ ] Localização do lugar no passe; aparece na tela bloqueada ao chegar
- [ ] Evento wallet_apple_saved

### 9. Divisão da conta no Splitwise

Mandar o resultado do "dividir conta" pro Splitwise da turma. A API tem OAuth; cada pessoa conecta a própria conta.

**DoR**
- [ ] Orleon registra o app no Splitwise (chave e segredo do cliente)
- [ ] Mapear quem é quem: pessoa do rolê ↔ amigo no Splitwise (e-mail)
- [ ] Definir se cria grupo novo por rolê ou usa um grupo existente

**DoD**
- [ ] Despesa criada com valores iguais aos do rolê, centavos inclusos
- [ ] Token de cada pessoa guardado só no servidor e revogável no Perfil
- [ ] Pix continua disponível pra quem não usa Splitwise
- [ ] Evento splitwise_exported

### 10. Reels do Instagram na ficha

Mesmo fluxo do TikTok (item 3) para Reels. A incorporação da Meta exige o recurso Meta oEmbed Read, com app da Meta e revisão.

**DoR**
- [ ] Orleon cria o app da Meta e pede o Meta oEmbed Read
- [ ] Revisão da Meta aprovada (pode levar semanas)

**DoD**
- [ ] Token do app só no servidor
- [ ] Reel removido ou privado some sem quebrar a ficha
- [ ] Mesmas regras de moderação e denúncia do item 3

## App nativo (Swift e Kotlin)

O nativo destrava três coisas que o PWA não tem: aparecer no menu de compartilhar do celular, estar fora do app (tela bloqueada, widget) e usar sensores em segundo plano. O backend atual (gateway no PC) serve os dois apps sem mudança de contrato.

DoR comum a todas as nativas: Apple Developer Program (US$ 99/ano) e Google Play (US$ 25, taxa única) ativos; projeto iOS e Android criados com login, sessão e chamadas à API atual; textos de permissão (localização, fotos, contatos) escritos e aprovados.

### N1. Receber links pelo menu de compartilhar (prioridade 1)

Share Extension no iOS e intent de compartilhamento no Android: Instagram, TikTok ou Google Maps → compartilhar → rolê vira indicação ou opção de votação.

**DoR**
- [ ] Tipos aceitos definidos: URL, texto, imagem
- [ ] Destinos definidos: Indicar, adicionar à votação aberta, mandar pra turma
- [ ] Item 4 (resolver lugar a partir do link) pronto no servidor

**DoD**
- [ ] rolê aparece no menu de compartilhar no iPhone e no Android
- [ ] Link do Maps, TikTok e Instagram resolve o lugar ou cai na busca com o texto
- [ ] Funciona sem abrir o app principal antes

### N2. Check-in por localização (prioridade 2)

Geofence no lugar do rolê decidido: chegou, faz check-in; saiu, pede "como foi?" com nota por item.

**DoR**
- [ ] Permissão "sempre" justificada em uma frase; fluxo quando a pessoa nega
- [ ] Raio e tempo mínimo no lugar definidos (ex.: 80 m, 20 min)
- [ ] Política: localização não sai do aparelho, só o evento chegou/saiu

**DoD**
- [ ] Geofence só ativo na janela do rolê (2 h antes a 6 h depois)
- [ ] Pedido de avaliação chega até 1 h depois de sair
- [ ] Bateria: sem rastreio contínuo
- [ ] Taxa de avaliação por rolê medida antes e depois

### N3. Live Activity, Dynamic Island e widget (prioridade 3)

Contagem da votação, placar ao vivo e "rolê em 2 h" na tela bloqueada; widget com o próximo rolê. No Android, notificação contínua e widget.

**DoR**
- [ ] Servidor manda push de atualização da Live Activity (token por atividade)
- [ ] Layouts compacto, expandido e tela bloqueada desenhados

**DoD**
- [ ] Placar atualiza em até 30 s após um voto
- [ ] Atividade encerra sozinha quando a votação fecha
- [ ] Widget mostra estado vazio bonito quando não há rolê

### N4. Story do Instagram com adesivo

Arte do rolê como fundo e selo como adesivo móvel no compositor de Stories. O link clicável continua manual (adesivo de link posto pela pessoa).

**DoR**
- [ ] App da Meta criado (o compartilhamento em Stories exige App ID do Facebook)
- [ ] Artes de fundo e adesivo exportadas em camadas separadas

**DoD**
- [ ] Abre o compositor do Instagram com fundo e adesivo prontos
- [ ] Sem Instagram instalado, cai no menu de compartilhar comum

### N5. TikTok e Snapchat

TikTok: kit de compartilhamento oficial abre a imagem/vídeo direto no editor. Snapchat: Creative Kit com adesivo e link anexado, único story com link clicável automático.

**DoR**
- [ ] Apps registrados no TikTok for Developers e no Snap Kit
- [ ] Revisão das duas plataformas aprovada

**DoD**
- [ ] Conteúdo chega no editor de cada app
- [ ] No Snapchat, o link abre a votação

### N6. Notificações com ação

Votar ou confirmar presença direto da notificação.

**DoR**
- [ ] Categorias de ação definidas (votar no líder, vou, não vou)

**DoD**
- [ ] Ação registra no servidor sem abrir o app
- [ ] Entrega medida contra o push do PWA

### N7. Convidar pelos contatos e votar no iMessage

Seletor de contatos nativo para convites; extensão do iMessage para votar dentro da conversa.

**DoR**
- [ ] Política: contatos não são enviados ao servidor, só o convite escolhido

**DoD**
- [ ] Convite sai pelo app de mensagens escolhido com o link certo
- [ ] Voto pelo iMessage aparece na votação em tempo real

### N8. Siri, Atalhos e Google Assistant

"Ei Siri, cria um rolê de boteco sexta" usa o mesmo extrator de IA do pedido.

**DoR**
- [ ] Frases e parâmetros (tipo, dia, turma) definidos

**DoD**
- [ ] Cria o pedido e devolve o link sem abrir o app

### N9. App Clip (QR na mesa)

QR no bar abre votação ou avaliação sem instalar o app.

**DoR**
- [ ] Domínio fixo com associação de app (hoje o servidor está num túnel que muda de endereço)
- [ ] Ao menos um bar parceiro para piloto

**DoD**
- [ ] App Clip abre em menos de 2 s e envia a avaliação
- [ ] Convite para instalar o app completo depois

### N10. Fotos do rolê automáticas

Sugere fotos da galeria tiradas no horário e perto do lugar pro álbum da turma.

**DoR**
- [ ] Acesso limitado à galeria (só as fotos escolhidas sobem)

**DoD**
- [ ] Nenhuma foto sobe sem a pessoa escolher
- [ ] Usa o mesmo álbum e o mesmo deck de escolha do PWA

### N11. Agenda direta e Wallet nativos

Grava no calendário do celular com lembrete, sem passar pelo .ics; cartões do Wallet (itens 7 e 8) com integração nativa.

**DoD**
- [ ] Evento criado com um toque e atualizado se o rolê mudar

### N12. Qualidade

Fim dos bugs de tela do iPhone (faixa preta, teclado), animações a 120 Hz (Rive e nativas), offline melhor e presença nas lojas.

**DoD**
- [ ] Paridade com as jornadas do E2E atual nos dois apps
- [ ] Aprovado na revisão da App Store e da Play Store

## Não viável e por quê

Nenhum destes muda com app nativo, salvo onde indicado.

| Ideia | Por que não | Nativo resolve? |
| --- | --- | --- |
| Criar evento direto no WhatsApp Eventos | Recurso só do app, sem API, link de preenchimento ou webhook | Não |
| Story do Instagram com link clicável automático | Adesivo de link só é posto à mão pela pessoa | Não (só o Snapchat permite) |
| Ler perfil ou feed do Instagram de quem usa o rolê | API de conta pessoal (Basic Display) encerrada em 04/12/2024; só contas Business e Creator | Não |
| Publicar direto no TikTok pelo PWA | Kit de compartilhamento é para app mobile; publicação por API exige login e auditoria | Sim (item N5) |
| Criar playlist no Spotify da pessoa | Modo de desenvolvimento: Premium obrigatório e até 5 usuários; cota estendida exige porte grande | Não |
| Puxar eventos do Sympla | API só dá ao organizador os próprios eventos | Não (só com parceria de casas e produtores) |
| 99 com destino preenchido | Sem link público documentado | Não |
| iFood | Sem API pública para consumidor | Não |
| Salvar nas listas do Google Maps | Sem API para listas do usuário | Não |
| Receber links pelo menu de compartilhar no iPhone pelo PWA | iOS não deixa PWA aparecer no menu (Android deixa) | Sim (item N1) |
| WhatsApp Business (Cloud API) para avisos | Exige número comercial e modelos aprovados; mensagens de atendimento pagas além de 1.000/mês desde 01/10/2026 | Não; o push do app cobre de graça |

## Ordem sugerida, custos e fontes

PWA primeiro, porque não custa nada e alimenta o catálogo; nativo depois, começando pelo menu de compartilhar.

1. Item 4: colar TikTok pra indicar lugar
2. Item 3: TikTok na ficha
3. Item 5: grupo do WhatsApp na turma
4. Itens 1 e 2: Threads, X e Telegram
5. Itens 7 e 9: Google Wallet e Splitwise, se o Orleon criar as contas
6. Nativo: N1 → N2 → N3 → N4

| Item | Custo | Quem cria |
| --- | --- | --- |
| Itens 1 a 6 | R$ 0 | — |
| Google Wallet | R$ 0 (conta de emissor + Google Cloud) | Orleon |
| Splitwise | R$ 0 (registro do app) | Orleon |
| Reels do Instagram | R$ 0, mas revisão da Meta | Orleon |
| Apple Wallet e app iOS | US$ 99/ano (Apple Developer Program) | Orleon |
| App Android | US$ 25, taxa única (Google Play) | Orleon |

**Fontes**

- [Meta: WhatsApp Events (05/11/2026)](https://about.fb.com/news/2026/11/whatsapp-events-brings-people-together-beyond-the-group-chat/)
- [PPC Land: convites de evento do WhatsApp para quem não tem conta](https://ppc.land/whatsapp-event-invites-now-reach-people-without-a-whatsapp-account/)
- [Meta: compartilhar em Stories do Instagram](https://developers.facebook.com/documentation/instagram-platform/sharing-to-stories)
- [Meta: changelog da plataforma do Instagram (oEmbed)](https://developers.facebook.com/docs/instagram-platform/changelog)
- [Meta: fim da Instagram Basic Display API](https://developers.facebook.com/blog/post/2024/09/04/update-on-instagram-basic-display-api)
- [TikTok: Embed Videos (oEmbed)](https://developers.tiktok.com/doc/embed-videos)
- [TikTok: Embed Player](https://developers.tiktok.com/doc/embed-player/)
- [Spotify: mudanças no modo de desenvolvimento (fev/2026)](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security)
- [Meta: Threads Web Intents](https://developers.facebook.com/docs/threads/threads-web-intents)
- [X: Post Web Intent](https://docs.x.com/x-for-websites/post-button/guides/web-intent)
- [Google Wallet: fluxo de passes na web](https://developers.google.com/wallet/generic/overview/add-to-google-wallet-flow)
- [Splitwise: SDK e API](https://www.npmjs.com/package/splitwise)
- [Zenvia: cobrança do WhatsApp Business em 2026](https://zenvia.com/blog/novas-regras-de-cobranca-do-whatsapp-business-2026/)
