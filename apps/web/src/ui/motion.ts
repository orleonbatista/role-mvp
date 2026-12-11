import type { Transition, Variants } from 'motion/react'

/* Sistema de movimento do rolê., no jeito do iOS:
   - molas definidas por duração visual + quique (o mesmo modelo do SwiftUI: .smooth, .snappy, .bouncy). Diferente de uma
     duração fixa, uma mola assim herda a velocidade do dedo ou da animação que ela interrompe, então nada "trava" no meio;
   - movimento breve e com propósito, sem desfoque animado em listas (pesa no iPhone e chama atenção demais);
   - quem pediu menos movimento no celular vê só opacidade: o MotionConfig do App cuida disso. */

export const ease = [0.22, 1, 0.36, 1] as const

/** resposta rápida e firme, quase sem quique: toques, botões, chips, indicadores */
export const spring: Transition = { type: 'spring', visualDuration: 0.3, bounce: 0.15 }
/** suave, sem quique: elementos que entram e saem de cena */
export const softSpring: Transition = { type: 'spring', visualDuration: 0.45, bounce: 0 }
/** elementos compartilhados entre telas (capa do lugar, composer) */
export const sharedSpring: Transition = { type: 'spring', visualDuration: 0.5, bounce: 0.1 }
/** com quique visível: comemorações e conquistas */
export const bouncy: Transition = { type: 'spring', visualDuration: 0.5, bounce: 0.35 }
/** troca de tela, como o push/pop da navegação do iOS */
export const navSpring: Transition = { type: 'spring', visualDuration: 0.42, bounce: 0 }

/* ---------- direção da navegação ----------
   push: a tela nova entra pela direita e a anterior recua um pouco por baixo;
   pop: o contrário (voltar, ou ir para uma aba);
   tab: troca entre abas, sem deslizar (como na barra de abas do iOS);
   fade: telas que dividem um elemento (capa, composer), para o elemento voar sozinho sem a tela deslizar junto.
   O App calcula a direção a cada troca de rota e guarda aqui antes de renderizar as telas. */
export type NavDir = 'push' | 'pop' | 'tab' | 'fade'
export const navState: { dir: NavDir } = { dir: 'tab' }

const BEHIND = '-28%'
export const page: Variants = {
  initial: (d: NavDir = 'tab') =>
    d === 'push' ? { x: '100%', opacity: 1, zIndex: 2 }
    : d === 'pop' ? { x: BEHIND, opacity: 0.7, zIndex: 1 }
    : d === 'fade' ? { opacity: 0, y: 12, zIndex: 2 }
    : { opacity: 0, zIndex: 2 },
  animate: (d: NavDir = 'tab') => ({
    x: 0, y: 0, opacity: 1,
    transition: d === 'tab' ? { duration: 0.2, ease } : d === 'fade' ? softSpring : navSpring,
  }),
  exit: (d: NavDir = 'tab') =>
    d === 'push' ? { x: BEHIND, opacity: 0.7, zIndex: 1, transition: navSpring }
    : d === 'pop' ? { x: '100%', zIndex: 2, transition: navSpring }
    : { opacity: 0, zIndex: 1, transition: { duration: 0.18, ease } },
}

/** listas em cascata só quando a tela abre indo em frente; ao voltar, a lista já aparece pronta (como no iOS) */
export const listInitial = () => (navState.dir === 'pop' ? false : 'initial')

export const list: Variants = {
  initial: {},
  animate: { transition: { staggerChildren: 0.04, delayChildren: 0.06 } },
}

export const item: Variants = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: softSpring },
}

export const pop: Variants = {
  initial: { opacity: 0, scale: 0.85 },
  animate: { opacity: 1, scale: 1, transition: spring },
  exit: { opacity: 0, scale: 0.85, transition: { duration: 0.15 } },
}

export const press = { whileTap: { scale: 0.97 }, transition: spring }
