import { BeerLoader, CelebrateHost } from '../ui/Celebrate'
import { ConfirmHost } from '../ui/Confirm'
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from 'motion/react'
import { navState, type NavDir } from '../ui/motion'
import { PullToRefresh } from './PullToRefresh'
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'

/* App instalado na tela de início fica aberto por dias com a versão antiga na memória; depois de um deploy,
   as partes carregadas sob demanda (Perfil, Turmas…) mudam de nome e a importação falha — antes isso deixava
   a tela toda preta. Agora: recarrega uma vez pra pegar a versão nova; se ainda falhar, mostra um aviso. */
function retryImport<T>(f: () => Promise<T>): Promise<T> {
  return f().catch((e) => {
    try {
      const k = 'role.chunkReload', last = Number(sessionStorage.getItem(k) ?? 0)
      if (Date.now() - last > 30_000) { sessionStorage.setItem(k, String(Date.now())); location.reload(); return new Promise<T>(() => {}) }
    } catch { /* */ }
    throw e
  })
}
class RouteError extends Component<{ children: ReactNode }, { err: boolean }> {
  state = { err: false }
  static getDerivedStateFromError() { return { err: true } }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <div className="absolute inset-0 grid place-content-center gap-4 bg-bg px-8 text-center">
        <p className="font-serif text-[30px] leading-tight">Não deu pra abrir esta tela<span className="text-accent">.</span></p>
        <p className="text-[14px] text-mute">Pode ser uma versão nova do app chegando, ou a conexão.</p>
        <button onClick={() => location.reload()} className="mx-auto h-12 rounded-full bg-accent px-6 text-[15px] font-medium text-accent-ink">Recarregar</button>
      </div>
    )
  }
}
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router'
import { PhoneFrame } from './PhoneFrame'
import { TabBar } from './TabBar'
import { ToastHost } from '../ui/Toast'
import { Skeleton } from '../ui/primitives'
import { useProfile } from '../lib/api'
import { captureSource, track } from '../lib/track'
import { Home } from '../features/Home'

// code-split: só a Home vai no bundle inicial; o resto carrega sob demanda
const Onboarding = lazy(() => retryImport(() => import('../features/Onboarding').then((m) => ({ default: m.Onboarding }))))
const NewRequest = lazy(() => retryImport(() => import('../features/NewRequest').then((m) => ({ default: m.NewRequest }))))
const Results = lazy(() => retryImport(() => import('../features/Results').then((m) => ({ default: m.Results }))))
const VotePage = lazy(() => retryImport(() => import('../features/Vote').then((m) => ({ default: m.VotePage }))))
const PlacePage = lazy(() => retryImport(() => import('../features/Place').then((m) => ({ default: m.PlacePage }))))
const ReviewPage = lazy(() => retryImport(() => import('../features/Review').then((m) => ({ default: m.ReviewPage }))))
const ProfilePage = lazy(() => retryImport(() => import('../features/Profile').then((m) => ({ default: m.ProfilePage }))))
const SuggestPage = lazy(() => retryImport(() => import('../features/Suggest').then((m) => ({ default: m.SuggestPage }))))
const ImportSuggestion = lazy(() => retryImport(() => import('../features/ImportSuggestion').then((m) => ({ default: m.ImportSuggestion }))))
const RegrasPage = lazy(() => retryImport(() => import('../features/Regras').then((m) => ({ default: m.RegrasPage }))))
const PartyPage = lazy(() => retryImport(() => import('../features/Party').then((m) => ({ default: m.PartyPage }))))
const EventInvite = lazy(() => retryImport(() => import('../features/EventInvite').then((m) => ({ default: m.EventInvite }))))
const DivulgarPage = lazy(() => retryImport(() => import('../features/Divulgar').then((m) => ({ default: m.DivulgarPage }))))
const ImportSubmission = lazy(() => retryImport(() => import('../features/ImportSubmission').then((m) => ({ default: m.ImportSubmission }))))
const CreatorPage = lazy(() => retryImport(() => import('../features/CreatorPage').then((m) => ({ default: m.CreatorPage }))))
const IndicarPage = lazy(() => retryImport(() => import('../features/Indicar').then((m) => ({ default: m.IndicarPage }))))
const FundadorPage = lazy(() => retryImport(() => import('../features/Fundador').then((m) => ({ default: m.FundadorPage }))))
const PrivacidadePage = lazy(() => retryImport(() => import('../features/Privacidade').then((m) => ({ default: m.PrivacidadePage }))))
const TurmasPage = lazy(() => retryImport(() => import('../features/Turmas').then((m) => ({ default: m.TurmasPage }))))
const JoinTurmaPage = lazy(() => retryImport(() => import('../features/Turmas').then((m) => ({ default: m.JoinTurmaPage }))))
const AppInvitePage = lazy(() => retryImport(() => import('../features/Social').then((m) => ({ default: m.AppInvitePage }))))
const BringPage = lazy(() => retryImport(() => import('../features/Ferramentas').then((m) => ({ default: m.BringPage }))))
const CuratedPage = lazy(() => retryImport(() => import('../features/Curated')))
const CuratorsPage = lazy(() => retryImport(() => import('../features/Curator').then((m) => ({ default: m.CuratorsPage }))))
const SocialPage = lazy(() => retryImport(() => import('../features/Social').then((m) => ({ default: m.SocialPage }))))
const PersonPage = lazy(() => retryImport(() => import('../features/Social').then((m) => ({ default: m.PersonPage }))))
const InboxPage = lazy(() => retryImport(() => import('../features/Inbox').then((m) => ({ default: m.InboxPage }))))
const FerramentasPage = lazy(() => retryImport(() => import('../features/Ferramentas').then((m) => ({ default: m.FerramentasPage }))))
const ListPage = lazy(() => retryImport(() => import('../features/Social').then((m) => ({ default: m.ListPage }))))
const QuickSearch = lazy(() => retryImport(() => import('../features/QuickSearch').then((m) => ({ default: m.QuickSearch }))))
const SemanaPage = lazy(() => retryImport(() => import('../features/Explore').then((m) => ({ default: m.SemanaPage }))))
const AgoraPage = lazy(() => retryImport(() => import('../features/Explore').then((m) => ({ default: m.AgoraPage }))))
const CompararPage = lazy(() => retryImport(() => import('../features/Explore').then((m) => ({ default: m.CompararPage }))))
const DiarioPage = lazy(() => retryImport(() => import('../features/Explore').then((m) => ({ default: m.DiarioPage }))))
const TestesPage = lazy(() => retryImport(() => import('../features/Testes').then((m) => ({ default: m.TestesPage }))))
const PainelPage = lazy(() => retryImport(() => import('../features/Painel').then((m) => ({ default: m.PainelPage }))))

const TAB_ROUTES = ['/', '/amigos', '/turmas', '/perfil']

const isTab = (p: string) => TAB_ROUTES.includes(p)
/* pares de telas que dividem um elemento (layoutId): a capa do lugar voa do card para o topo da tela do lugar, e o
   composer da Home vira o pedido. Nesses casos a tela só esmaece, para o elemento voar sozinho sem a tela deslizar junto. */
const SHARED: [RegExp, RegExp][] = [[/^\/$/, /^\/lugar\//], [/^\/pedido\//, /^\/lugar\//], [/^\/$/, /^\/novo$/]]
const shares = (a: string, b: string) => SHARED.some(([x, y]) => (x.test(a) && y.test(b)) || (x.test(b) && y.test(a)))

/** direção da troca de tela, como na navegação do iOS: ir em frente empurra a tela nova da direita; voltar (ou ir para
 *  uma aba) faz o caminho inverso; trocar de aba só esmaece. Calculada durante a renderização e guardada em navState
 *  para as telas (Page) e as listas lerem antes de montar. */
function useNavDir(pathname: string): NavDir {
  const navType = useNavigationType()
  const seen = useRef(pathname)
  const dir = useRef<NavDir>('tab')
  if (seen.current !== pathname) {
    const from = seen.current
    dir.current = shares(from, pathname) ? 'fade'
      : isTab(from) && isTab(pathname) ? 'tab'
      : navType === 'POP' || isTab(pathname) ? 'pop'
      : 'push'
    seen.current = pathname
  }
  navState.dir = dir.current
  return dir.current
}

/** tela de carregamento. delayed: só aparece se a espera passar de ~0,4 s (tela que abre rápido não pisca a caneca) */
function Fallback({ delayed = false }: { delayed?: boolean }) {
  return (
    <motion.div className="absolute inset-0 grid content-start gap-3 bg-bg px-5 pt-safe-lg" role="status" aria-label="Carregando"
      initial={delayed ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ delay: 0.4, duration: 0.25 }}>
      <div className="mb-2 flex items-center gap-3"><BeerLoader size={30} /><span className="font-serif text-[26px] italic">rolê<span className="text-accent">.</span></span></div>
      <Skeleton className="h-10 w-2/3" /><Skeleton className="h-40" /><Skeleton className="h-40" />
    </motion.div>
  )
}

export function App() {
  const location = useLocation()
  const navDir = useNavDir(location.pathname)
  const { data: profile, isLoading } = useProfile()
  // a abertura mostra a marca por pelo menos ~0,5 s: sem isso a tela de carregamento piscava e parecia não existir
  const [booted, setBooted] = useState(false)
  useEffect(() => { const t = setTimeout(() => setBooted(true), 500); return () => clearTimeout(t) }, [])
  const isPublic = ['/curados', '/l/', '/k/', '/a/', '/t/', '/u/', '/lista/', '/ferramentas', '/r/', '/s/', '/e/', '/p/', '/lugar/', '/avaliar/', '/divulgar', '/indicar', '/fundador', '/testes', '/painel', '/privacidade', '/regras', '/semana'].some((p) => location.pathname.startsWith(p))
  const needsOnboarding = !isLoading && !profile?.onboarded && !location.pathname.startsWith('/onboarding') && !isPublic
  // /perfil/ (com barra no fim, como o GitHub Pages serve as rotas fixas) vira /perfil: antes a barra inferior sumia
  // nessas telas porque a rota não batia
  const trailing = location.pathname.length > 1 && location.pathname.endsWith('/')

  useEffect(() => {
    const src = captureSource()
    track('app_open', { referrer: document.referrer || undefined, via: src ?? undefined })
  }, [])
  useEffect(() => { track('screen', { path: location.pathname }) }, [location.pathname])

  if (trailing) return <Navigate to={`${location.pathname.replace(/\/+$/, '')}${location.search}${location.hash}`} replace />
  return (
    <MotionConfig reducedMotion="user">
      <PhoneFrame>
        <ToastHost>
          <PullToRefresh />
          <CelebrateHost />
          <LayoutGroup>
            <AnimatePresence initial={false} custom={navDir}>
              {(isLoading || !booted) && !isPublic ? (
                <Fallback key="boot" />
              ) : needsOnboarding ? (
                <Navigate key="redirect" to="/onboarding" replace />
              ) : (
                <Routes location={location} key={location.pathname}>
                  <Route path="/" element={<Home />} />
                  {[
                    ['/onboarding', <Onboarding />], ['/novo', <NewRequest />], ['/pedido/:id', <Results />], ['/r/:id', <VotePage />],
                    ['/lugar/:id', <PlacePage />], ['/avaliar/:id', <ReviewPage />], ['/perfil', <ProfilePage />], ['/testes', <TestesPage />], ['/painel', <PainelPage />],
                    ['/s/:id', <SuggestPage />], ['/i/:id', <ImportSuggestion />],
                    ['/e/:id', <EventInvite />], ['/divulgar', <DivulgarPage />], ['/c/:id', <ImportSubmission />], ['/p/:handle', <CreatorPage />], ['/indicar', <IndicarPage />], ['/fundador', <FundadorPage />], ['/privacidade', <PrivacidadePage />], ['/regras', <RegrasPage />], ['/turmas', <TurmasPage />], ['/t/:token', <JoinTurmaPage />], ['/a/:token', <AppInvitePage />], ['/l/:id', <BringPage />], ['/k/:id', <PartyPage />], ['/buscar', <QuickSearch />], ['/curados', <CuratedPage />], ['/curadores', <CuratorsPage />], ['/amigos', <SocialPage />], ['/u/:pid', <PersonPage />], ['/lista/:id', <ListPage />], ['/notificacoes', <InboxPage />], ['/ferramentas', <FerramentasPage />], ['/semana', <SemanaPage />], ['/agora', <AgoraPage />], ['/comparar', <CompararPage />], ['/diario', <DiarioPage />],
                  ].map(([path, el]) => (
                    <Route key={path as string} path={path as string} element={<RouteError><Suspense fallback={<Fallback delayed />}>{el}</Suspense></RouteError>} />
                  ))}
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              )}
            </AnimatePresence>
          </LayoutGroup>
          {/* a votação também mostra a barra pra quem tem cadastro: quem chega pelo link do zap consegue navegar pelo app */}
          <TabBar visible={(TAB_ROUTES.includes(location.pathname) || location.pathname.startsWith('/r/')) && !!profile?.onboarded} />
          <ConfirmHost />
        </ToastHost>
      </PhoneFrame>
    </MotionConfig>
  )
}
