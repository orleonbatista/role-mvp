import { Link } from 'react-router'
import { Page, TopBar } from '../ui/primitives'

/** Regras da comunidade e como a moderação funciona (link na denúncia e na privacidade). */
export function RegrasPage() {
  const S = ({ t, children }: { t: string; children: React.ReactNode }) => (
    <section className="mt-7">
      <h2 className="text-[13px] uppercase tracking-[0.14em] text-mute">{t}</h2>
      <div className="mt-2 grid gap-2 text-[14px] leading-relaxed text-ink/85">{children}</div>
    </section>
  )
  return (
    <Page>
      <TopBar title="Regras" />
      <div className="px-5 pb-16">
        <h1 className="font-serif text-[40px] leading-[0.95] tracking-tight">Regras da <em className="text-accent">comunidade</em></h1>
        <p className="mt-3 text-[13px] text-mute">Valem pra recados, chat das turmas, avaliações, sugestões, fotos e convites.</p>

        <S t="Pode">
          <p>Opinião sincera sobre um lugar, inclusive crítica dura ("atendimento péssimo"). Gíria, zoeira entre amigos, palavrão sem alvo.</p>
          <p>Indicar lugar que você frequenta, mesmo sendo dono ou trabalhando lá, desde que diga isso.</p>
        </S>
        <S t="Não pode">
          <p><b className="font-medium">Ofensa pessoal, ameaça ou discurso de ódio</b> contra qualquer pessoa ou grupo.</p>
          <p><b className="font-medium">Assédio ou conteúdo sexual</b>, inclusive em fotos.</p>
          <p><b className="font-medium">Propaganda e spam:</b> pedir contato, mandar link, telefone, cupom ou Pix fora do lugar certo.</p>
          <p><b className="font-medium">Dado pessoal de outra pessoa</b> (telefone, endereço, foto sem consentimento).</p>
          <p><b className="font-medium">Avaliação falsa</b> (de quem não foi) ou combinada pra subir ou derrubar uma casa.</p>
        </S>
        <S t="Como a moderação funciona">
          <p>Comentários de lugares passam por uma checagem automática antes de ficarem públicos.</p>
          <p>Qualquer pessoa pode denunciar pelo ícone de bandeira. Na primeira denúncia de um texto, a IA confere: se for ofensa, assédio, spam ou dado pessoal, ele some na hora.</p>
          <p>Cada denúncia tem um peso: de curador ou de quem já tem nível alto na curadoria vale mais. Quando a soma chega a 3, o conteúdo some até a curadoria revisar.</p>
          <p>A curadoria decide: remove de vez ou devolve. Ninguém fica sabendo quem denunciou. Denúncia em massa (mais de 20 por hora) é bloqueada.</p>
          <p>Quem insiste em quebrar as regras pode perder o acesso a chat, recados e avaliações.</p>
        </S>
        <p className="mt-8 text-[13px] text-mute">Veja também o <Link to="/privacidade" className="text-accent">aviso de privacidade</Link>.</p>
      </div>
    </Page>
  )
}
