import { Page, TopBar } from '../ui/primitives'

/** Aviso de privacidade (LGPD) — linguagem simples, o que o rolê guarda, pra quê e como apagar. */
export function PrivacidadePage() {
  const S = ({ t, children }: { t: string; children: React.ReactNode }) => (
    <section className="mt-7">
      <h2 className="text-[13px] uppercase tracking-[0.14em] text-mute">{t}</h2>
      <div className="mt-2 grid gap-2 text-[14px] leading-relaxed text-ink/85">{children}</div>
    </section>
  )
  return (
    <Page>
      <TopBar title="Privacidade" />
      <div className="px-5 pb-16">
        <h1 className="font-serif text-[40px] leading-[0.95] tracking-tight">Aviso de <em className="text-accent">privacidade</em></h1>
        <p className="mt-3 text-[13px] text-mute">Versão de teste (MVP) · atualizado em 05/12/2026 (servidor na AWS, convites)</p>

        <S t="O que guardamos">
          <p><b className="font-medium">Perfil:</b> nome, @, gosto (estilos e vibes) e sua região arredondada a ~1 km. Nunca o endereço, o CEP ou a localização exata.</p>
          <p><b className="font-medium">Conta Google (se você entrar com ela):</b> e-mail e o identificador da conta, só pra você entrar de outro celular.</p>
          <p><b className="font-medium">O que você faz no app:</b> pedidos, votos, sugestões, avaliações de lugares ("quem foi"), lugares que indicou e as turmas de que participa.</p>
          <p><b className="font-medium">Check-in e dias livres:</b> quando você faz check-in num lugar (o app confere o GPS na hora, sem guardar a posição) e os dias que marca como livres numa votação.</p>
          <p><b className="font-medium">Uso:</b> eventos anônimos de navegação (telas, cliques principais) pra melhorar o app.</p>
        </S>
        <S t="Pra quê">
          <p>Montar recomendações pro seu gosto e perto de você, fazer as votações com a sua turma, formar a nota da comunidade e mostrar onde falta curadoria.</p>
          <p>Não vendemos dados e não usamos pra anúncio.</p>
        </S>
        <S t="Quem vê o quê">
          <p>Seu nome aparece pra quem participa das mesmas votações e turmas, e junto das suas avaliações públicas. Gosto e região não aparecem pra ninguém.</p>
          <p>Comentários passam por moderação automática antes de ficarem públicos. Veja as <a href="regras" className="text-accent">regras da comunidade</a>.</p>
          <p><b className="font-medium">Votação:</b> “não topo” e dias livres aparecem com o nome que você usou pra votar. A compatibilidade (“combina com 3 de 5 da turma”) usa os estilos do perfil de quem participa, sem mostrar de quem é cada gosto.</p>
          <p><b className="font-medium">Casas verificadas:</b> veem só o tipo de rolê das votações abertas no bairro delas (ocasião, tamanho do grupo, estilo, sem nomes e sem o texto do pedido) e podem mandar uma oferta. Quem cria a votação pode desligar isso.</p>
          <p><b className="font-medium">Convites com lista de presença:</b> o nome que você digita ao confirmar aparece pra quem abrir o mesmo convite.</p>
        </S>
        <S t="Onde fica">
          <p>No seu aparelho e, durante a fase de testes, na nuvem da Amazon (AWS, servidores nos EUA), com banco criptografado e acesso só do responsável pelo projeto. Fotos, notas e horários do Google aparecem ao vivo e não são guardados.</p>
          <p><b className="font-medium">IA:</b> o texto dos seus pedidos (sem seu nome, e-mail ou região) é processado por um serviço de IA na nuvem (Google Gemini; reservas: Groq, OpenRouter)  No plano gratuito do Gemini, o Google pode revisar e usar esses textos para melhorar a IA dele. Não escreva dados pessoais no pedido.</p>
        </S>
        <S t="Seus direitos (LGPD)">
          <p>Você pode ver, corrigir (Perfil → editar gosto) e <b className="font-medium">apagar tudo</b> (Perfil → Seus dados → Apagar meus dados). Ao apagar, seu perfil, avaliações e participação em turmas saem do servidor; nos votos antigos seu nome vira "Alguém".</p>
          <p>Dúvidas: fale com o responsável pelo teste pelo botão de feedback.</p>
        </S>
      </div>
    </Page>
  )
}
