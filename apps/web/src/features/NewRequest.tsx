import { celebrate } from '../ui/Celebrate'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AlertCircle, ArrowUp, Banknote, Clock, MapPin, Minus, Music2, Plus, Sparkles, Tag as TagIcon, Users, Wand2 } from 'lucide-react'
import { Chip, Page, TopBar, cx } from '../ui/primitives'
import { ease, pop } from '../ui/motion'
import { OCCASIONS, VIBES, nicheLabel, occasionLabel, vibeLabel } from '../lib/labels'
import { track } from '../lib/track'
import { isVague, parseRequest } from '../data/ranker'
import { previewLocal } from '../data/llm'
import { parseText, useCreateRequest, useDeleteRequest } from '../lib/api'
import { turmaName, useTurmas } from './Turmas'
import { CheersMugs } from '../ui/Celebrate'
import type { Criteria, Occasion, Vibe } from '../lib/types'
import { placeById } from '../data/seeds/places'
import { editOption } from '../data/remote'
import { OnlyCuratedChip, useOnlyCurated } from '../ui/OnlyCurated'

const EXAMPLES = [
  'aniversário pra 14 pessoas sábado em Pinheiros, até R$ 90',
  'listening bar tranquilo pra um date na quinta',
  'quero comer acepipes com chopp gelado, boteco raiz',
  'balada de eletrônica underground pra ir sozinho',
  'happy hour da firma pra 25 perto da Paulista',
  'domingo à tarde ao ar livre, pet friendly',
]

const TAG_TEXT: Record<string, string> = { vegano: 'vegano', samba: 'samba', pet: 'pet friendly', acessivel: 'acessível', karaoke: 'karaokê', funk: 'funk', sertanejo: 'sertanejo', 'open-bar': 'open bar' }

export function NewRequest() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const create = useCreateRequest()
  const del = useDeleteRequest()
  const replaces = params.get('substitui')
  // votação a partir de um lugar (chat da turma): o lugar entra fixo nas opções
  const fixed = params.get('lugar') ? placeById.get(params.get('lugar')!) : undefined
  const [text, setText] = useState(params.get('t') ?? (fixed ? `Rolê no ${fixed.name}${fixed.hood ? ` em ${fixed.hood}` : ''}` : ''))
  const [parsed, setParsed] = useState<Criteria | null>(null)
  const [occasion, setOccasion] = useState<Occasion | undefined>((params.get('o') as Occasion) || undefined)
  const [group, setGroup] = useState<number | undefined>()
  const [vibes, setVibes] = useState<Vibe[]>([])
  const [onlyCurated, setOnlyCurated] = useOnlyCurated()
  const [clarify, setClarify] = useState(false)
  const [ex, setEx] = useState(0)
  const turmaId = params.get('turma') ?? undefined
  const turma = useTurmas().data?.find((t) => t.id === turmaId)
  const ta = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const id = setInterval(() => setEx((x) => (x + 1) % EXAMPLES.length), 3200)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    if (!text.trim()) { setParsed(null); return }
    const t = setTimeout(() => parseText(text).then(setParsed), 220)
    return () => clearTimeout(t)
  }, [text])

  useEffect(() => { setTimeout(() => ta.current?.focus(), 450) }, [])
  // prévia do local pela IA: só quando o texto cita um lugar e a pessoa parou de digitar (a chamada fica em cache
  // e o envio do pedido reaproveita)
  const [aiLocal, setAiLocal] = useState<string | null>(null)
  useEffect(() => {
    setAiLocal(null)
    const t = text.trim()
    if (t.length < 12 || !/\b(no|na|em|perto|pertinho|proxim|próxim|bairro|centro|zona|lado|regi[aã]o|esta[cç][aã]o|metr[oô])\b/i.test(t)) return
    let alive = true
    const h = setTimeout(() => { void previewLocal(t).then((l) => { if (alive) setAiLocal(l) }) }, 1400)
    return () => { alive = false; clearTimeout(h) }
  }, [text])

  const occ = occasion ?? parsed?.occasion
  const size = group ?? parsed?.groupSize ?? 4

  const detected: { key: string; icon: React.ReactNode; label: string }[] = []
  if (occ) detected.push({ key: 'o', icon: <Sparkles size={12} />, label: occasionLabel(occ) })
  if (parsed && (parsed.groupSize > 2 || group)) detected.push({ key: 'g', icon: <Users size={12} />, label: `${size} pessoas` })
  // local: o que a IA entendeu (qualquer cidade) vale mais que as regras (bairros de SP)
  if (aiLocal) detected.push({ key: 'h', icon: <MapPin size={12} />, label: aiLocal })
  else if (parsed?.hood) detected.push({ key: 'h', icon: <MapPin size={12} />, label: parsed.hood })
  // referência fora dos bairros ("metrô Tatuapé"): mostra como a pessoa escreveu, com acento
  else if (parsed?.where) detected.push({ key: 'h', icon: <MapPin size={12} />, label: spanOf(text, parsed.where) })
  if (parsed?.when) detected.push({ key: 'w', icon: <Clock size={12} />, label: parsed.when.label })
  if (parsed?.budget) detected.push({ key: 'b', icon: <Banknote size={12} />, label: `até R$ ${parsed.budget}` })
  parsed?.niches.forEach((n) => detected.push({ key: 'n' + n, icon: <Music2 size={12} />, label: nicheLabel(n) }))
  parsed?.vibes.forEach((v) => detected.push({ key: 'v' + v, icon: null, label: vibeLabel(v) }))
  parsed?.tags.filter((t) => !parsed.unmet.includes(TAG_TEXT[t]) && !parsed.unmet.includes(t)).forEach((t) => detected.push({ key: 't' + t, icon: <TagIcon size={12} />, label: TAG_TEXT[t] }))
  const unmet = parsed?.unmet ?? []

  async function submit(force = false) {
    if (text.trim().length < 6) return
    // pedido vago: pergunta antes de chutar (uma vez)
    // analisa o texto atual na hora (a análise ao vivo tem debounce e pode estar atrasada)
    const now = parseRequest(text)
    const vague = isVague({ ...now, occasion: occasion ?? now.occasion, vibes: [...now.vibes, ...vibes] })
    if (vague && !force && !clarify) { setClarify(true); track('clarify_shown', { text }); return }
    const { id } = await create.mutateAsync({ text, groupId: turmaId, overrides: { occasion, groupSize: group, vibes: vibes.length ? [...new Set([...(parsed?.vibes ?? []), ...vibes])] : undefined, onlyCurated: onlyCurated || undefined } })
    // editar = novo pedido no lugar do antigo (a votação recomeça com as opções novas)
    if (replaces && /^r-[a-z0-9-]{1,24}$/.test(replaces)) await del.mutateAsync(replaces).catch(() => {})
    // o lugar escolhido no chat entra na votação (o pedido sobe pro servidor em segundo plano; tenta algumas vezes)
    if (fixed) void (async () => { for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 1200 * (i + 1))); if (await editOption(id, 'add', fixed).catch(() => false)) return } })()
    track('request_created', { vague, clarified: clarify, groupSize: group ?? now.groupSize, occasion: occasion ?? now.occasion, niches: now.niches, unmet })
    celebrate({ kind: 'cheers', title: 'Rolê criado!', text: 'Agora é só mandar pro grupo votar' })
    nav(`/pedido/${id}`, { replace: true })
  }

  const footer = (
        <motion.button
          whileTap={{ scale: 0.98 }}
          disabled={text.trim().length < 6 || create.isPending}
          onClick={() => submit()}
          className={cx(
            'relative flex h-14 w-full items-center justify-center gap-2 overflow-hidden rounded-full font-medium transition-all duration-500',
            text.trim().length >= 6 ? 'bg-accent text-accent-ink shadow-[0_10px_40px_-10px_rgba(198,255,61,0.7)]' : 'bg-white/[0.06] text-faint',
          )}
        >
          {create.isPending ? (
            <>
              <motion.span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent" animate={{ x: ['-100%', '100%'] }} transition={{ repeat: Infinity, duration: 1 }} />
              <span className="relative">Procurando o rolê…</span>
            </>
          ) : (
            <>{clarify ? 'Buscar com esses filtros' : 'Encontrar o rolê'} <ArrowUp size={16} /></>
          )}
        </motion.button>
  )

  return (
    <Page footer={footer} chrome={create.isPending ? <SearchSteps /> : undefined}>
      <TopBar title={replaces ? 'Editar pedido' : 'Novo pedido'} />
      <div className="px-5 pt-2">
        {turma && (
          <p className="mb-3 flex items-center gap-2 rounded-full bg-accent/10 px-4 py-2 text-[13px] text-accent">
            <Users size={14} />Pra {turmaName(turma)} · {turma.members.length} pessoas
          </p>
        )}
        <motion.div layoutId="composer" transition={{ type: 'spring', stiffness: 300, damping: 34 }} className="relative rounded-[28px] border border-line bg-surface p-4">
          <div className="relative">
            <textarea
              ref={ta}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit() }}
              aria-label="Descreva o rolê"
              rows={4}
              className="relative z-10 w-full bg-transparent text-[19px] leading-snug outline-none"
            />
            <AnimatePresence mode="wait">
              {!text && (
                <motion.p
                  key={ex}
                  initial={{ opacity: 0, y: 8, filter: 'blur(4px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { filter: 'none' } }}
                  exit={{ opacity: 0, y: -8, filter: 'blur(4px)' }}
                  transition={{ duration: 0.45, ease }}
                  className="pointer-events-none absolute inset-0 text-[19px] leading-snug text-faint"
                >
                  {EXAMPLES[ex]}
                </motion.p>
              )}
            </AnimatePresence>
          </div>

          <div className="flex min-h-8 flex-wrap items-center gap-1.5">
            <AnimatePresence mode="popLayout">
              {detected.map((d) => (
                <motion.span key={d.key} layout variants={pop} initial="initial" animate="animate" exit="exit" className="inline-flex h-7 items-center gap-1 rounded-full bg-accent/12 px-2.5 text-xs text-accent">
                  {d.icon}{d.label}
                </motion.span>
              ))}
            </AnimatePresence>
            {!detected.length && <span className="flex items-center gap-1.5 text-xs text-faint"><Wand2 size={12} /> a IA entende ocasião, grupo, dia, bairro, preço e vibe</span>}
          </div>
          <AnimatePresence>
            {unmet.length > 0 && (
              <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="mt-2 flex items-center gap-1.5 overflow-hidden text-xs text-amber-300/90">
                <AlertCircle size={12} /> Ainda não tenho {unmet.join(' nem ')} no catálogo — vou trazer o mais próximo.
              </motion.p>
            )}
          </AnimatePresence>
        </motion.div>

        <AnimatePresence>
          {clarify && (
            <motion.div initial={{ opacity: 0, y: -8, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.45, ease }} className="overflow-hidden">
              <div className="mt-4 rounded-[24px] border border-accent/25 bg-accent/[0.05] p-4">
                <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-accent"><Sparkles size={13} /> Me ajuda a acertar</p>
                <p className="mt-2 text-[14px] text-ink/85">Ficou bem aberto. Escolhe a ocasião ou o clima abaixo — ou busca assim mesmo.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {VIBES.map((v) => <Chip key={v.id} active={vibes.includes(v.id)} onClick={() => setVibes((a) => (a.includes(v.id) ? a.filter((x) => x !== v.id) : [...a, v.id]))}>{v.label}</Chip>)}
                </div>
                <button onClick={() => submit(true)} className="mt-3 text-xs text-mute underline decoration-white/20 underline-offset-4 hover:text-ink">Buscar assim mesmo</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0, transition: { delay: 0.2, duration: 0.5, ease } }}>
          <p className="mb-2.5 mt-7 text-[13px] uppercase tracking-[0.14em] text-mute">Lugares</p>
          <div className="flex flex-wrap items-center gap-2">
            <OnlyCuratedChip on={onlyCurated} onChange={setOnlyCurated} />
            <span className="text-[12px] text-faint">{onlyCurated ? 'só o que a comunidade aprovou' : 'curados primeiro, completa com lugares reais da cidade'}</span>
          </div>

          <p className="mb-2.5 mt-7 text-[13px] uppercase tracking-[0.14em] text-mute">Ocasião</p>
          <div className="flex flex-wrap gap-2">
            {OCCASIONS.map((o) => (
              <Chip key={o.id} active={occ === o.id} onClick={() => setOccasion(occasion === o.id ? undefined : o.id)}>{o.label}</Chip>
            ))}
          </div>

          <p className="mb-2.5 mt-7 text-[13px] uppercase tracking-[0.14em] text-mute">Quantas pessoas</p>
          <div className="flex items-center gap-4">
            <Stepper label="Menos uma pessoa" onClick={() => setGroup(Math.max(1, size - 1))}><Minus size={16} /></Stepper>
            <div className="w-14 overflow-hidden text-center font-serif text-5xl leading-none">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span key={size} className="inline-block" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -30, opacity: 0 }} transition={{ type: 'spring', stiffness: 400, damping: 30 }}>
                  {size}
                </motion.span>
              </AnimatePresence>
            </div>
            <Stepper label="Mais uma pessoa" onClick={() => setGroup(Math.min(80, size + 1))}><Plus size={16} /></Stepper>
          </div>
        </motion.div>
      </div>

    </Page>
  )
}

function Stepper({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return (
    <motion.button whileTap={{ scale: 0.88 }} onClick={onClick} aria-label={label} className="grid size-11 place-items-center rounded-full bg-white/[0.07] hover:bg-white/[0.1]">
      {children}
    </motion.button>
  )
}

/** o que acontece enquanto o pedido é montado (6–9 s): a pessoa vê o trabalho em vez de uma tela parada */
const STEPS = ['Entendendo o pedido', 'Buscando lugares abertos no Google', 'Conferindo nota, horário e área externa', 'A IA escolhendo as melhores opções']
function SearchSteps() {
  const [i, setI] = useState(0)
  useEffect(() => {
    const ts = [1600, 3400, 5000].map((ms, k) => setTimeout(() => setI(k + 1), ms))
    return () => ts.forEach(clearTimeout)
  }, [])
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="absolute inset-0 z-30 grid place-items-center bg-bg/80 px-8 backdrop-blur-md" role="status" aria-live="polite">
      <div className="w-full max-w-[320px] rounded-[28px] border border-line bg-surface p-5">
        <div className="-mt-2 mb-2 flex justify-center"><CheersMugs size={150} loop /></div>
        <p className="font-serif text-[28px] leading-none">Montando o rolê<span className="text-accent">…</span></p>
        <ul className="mt-5 grid gap-3">
          {STEPS.map((s, k) => (
            <li key={s} className={cx('flex items-center gap-3 text-[14px] transition-colors', k <= i ? 'text-ink' : 'text-faint')}>
              <span className={cx('grid size-5 shrink-0 place-items-center rounded-full border', k < i ? 'border-accent bg-accent text-accent-ink' : k === i ? 'border-accent' : 'border-line')}>
                {k < i ? <svg viewBox="0 0 12 12" className="size-3" aria-hidden><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                  : k === i ? <motion.span className="size-2 rounded-full bg-accent" animate={{ opacity: [1, 0.3, 1] }} transition={{ repeat: Infinity, duration: 1 }} /> : null}
              </span>
              {s}
            </li>
          ))}
        </ul>
      </div>
    </motion.div>
  )
}

/** trecho original do texto que corresponde a um termo já normalizado ("metro tatuape" → "metrô Tatuapé") */
function spanOf(text: string, target: string) {
  let flat = ''
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    const n = text[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    for (const ch of n) { flat += ch; at.push(i) }
  }
  const k = flat.indexOf(target)
  if (k < 0) return target
  const out = text.slice(at[k], at[k + target.length - 1] + 1)
  return out.charAt(0).toUpperCase() + out.slice(1)
}
