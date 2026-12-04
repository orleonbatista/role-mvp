import { useState } from 'react'
import { Star, ChevronDown } from 'lucide-react'
import type { Aspect, Review } from '../lib/types'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export const ASPECTS: [Aspect, string][] = [
  ['atendimento', 'Atendimento'], ['ambiente', 'Ambiente'], ['comida', 'Comida'], ['bebida', 'Bebida'], ['custo', 'Custo-benefício'],
]
export const WITH: [NonNullable<Review['with']>, string][] = [
  ['amigos', 'Amigos'], ['date', 'Date'], ['aniversario', 'Aniversário'], ['trabalho', 'Trabalho'], ['familia', 'Família'], ['solo', 'Sozinho'],
]
export const withLabel = (w?: Review['with']) => WITH.find(([k]) => k === w)?.[1]
export const aspectLabel = (a: Aspect) => ASPECTS.find(([k]) => k === a)?.[1] ?? a
/** nota 0–10 com vírgula */
export const fmtScore = (n?: number | null) => (n == null ? '' : n.toFixed(1).replace('.', ','))

export interface Details { aspects: Partial<Record<Aspect, number>>; again?: boolean; with?: Review['with'] }
export const emptyDetails = (): Details => ({ aspects: {} })

/** Detalhes opcionais da avaliação: nota por item, voltaria e com quem foi. */
export function ReviewDetailsInput({ value, onChange }: { value: Details; onChange: (d: Details) => void }) {
  const [open, setOpen] = useState(Object.keys(value.aspects).length > 0)
  const setAspect = (k: Aspect, n: number) => onChange({ ...value, aspects: { ...value.aspects, [k]: value.aspects[k] === n ? undefined : n } })
  return (
    <div className="mt-3 space-y-3">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex w-full items-center justify-between rounded-[14px] border border-line px-3 py-2.5 text-[13px] text-mute">
        <span>Nota por item <span className="text-mute/70">(opcional)</span></span>
        <ChevronDown size={16} className={cx('transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="space-y-1.5 rounded-[14px] bg-white/[0.03] p-3">
          {ASPECTS.map(([k, l]) => (
            <div key={k} className="flex items-center justify-between">
              <span className="text-[13px]">{l}</span>
              <div className="flex" role="radiogroup" aria-label={l}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={value.aspects[k] === n} aria-label={`${n} de 5`}
                    onClick={() => setAspect(k, n)} className="p-1">
                    <Star size={20} className={(value.aspects[k] ?? 0) >= n ? 'fill-accent text-accent' : 'text-line'} aria-hidden />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-mute">Voltaria?</span>
        <div className="flex gap-2" role="radiogroup" aria-label="Voltaria?">
          {([[true, 'Sim'], [false, 'Não']] as const).map(([v, l]) => (
            <button key={l} type="button" role="radio" aria-checked={value.again === v}
              onClick={() => onChange({ ...value, again: value.again === v ? undefined : v })}
              className={cx('h-8 rounded-full border px-4 text-[13px]', value.again === v ? 'border-accent bg-accent/10 text-ink' : 'border-line text-mute')}>{l}</button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-[13px] text-mute">Foi com quem?</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Foi com quem?">
          {WITH.map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={value.with === k}
              onClick={() => onChange({ ...value, with: value.with === k ? undefined : k })}
              className={cx('h-8 rounded-full border px-3 text-[12px]', value.with === k ? 'border-accent bg-accent/10 text-ink' : 'border-line text-mute')}>{l}</button>
          ))}
        </div>
      </div>
    </div>
  )
}

/** limpa os vazios antes de mandar */
export function detailsPayload(d: Details) {
  const aspects = Object.fromEntries(Object.entries(d.aspects).filter(([, v]) => typeof v === 'number')) as Details['aspects']
  return { ...(Object.keys(aspects).length ? { aspects } : {}), ...(d.again != null ? { again: d.again } : {}), ...(d.with ? { with: d.with } : {}) }
}

/** linha de detalhes de uma avaliação: nota, itens, voltaria, com quem */
export function ReviewMeta({ score, aspects, again, with: w }: { score?: number; aspects?: Partial<Record<Aspect, number>>; again?: boolean; with?: Review['with'] }) {
  const chips = ASPECTS.filter(([k]) => aspects?.[k]).map(([k, l]) => `${l} ${aspects![k]}/5`)
  if (again != null) chips.push(again ? 'Voltaria' : 'Não voltaria')
  const wl = withLabel(w); if (wl) chips.push(`Com ${wl.toLowerCase()}`)
  if (score == null && !chips.length) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {score != null && <span className="inline-flex h-6 items-center gap-1 rounded-full bg-accent/15 px-2 text-[12px] font-medium text-accent"><Star size={11} className="fill-accent" aria-hidden />{fmtScore(score)}</span>}
      {chips.map((c) => <span key={c} className="inline-flex h-6 items-center rounded-full bg-white/[0.05] px-2 text-[11px] text-mute">{c}</span>)}
    </div>
  )
}

/** médias por item + % que voltaria */
export function AspectSummary({ aspects, again }: { aspects?: Partial<Record<Aspect, [number, number]>>; again?: [number, number] | null }) {
  const rows = ASPECTS.filter(([k]) => aspects?.[k])
  if (!rows.length && !again) return null
  return (
    <div className="mb-1 rounded-[20px] bg-surface p-4">
      {rows.map(([k, l]) => {
        const [avg, n] = aspects![k]!
        return (
          <div key={k} className="flex items-center gap-3 py-1">
            <span className="w-28 shrink-0 text-[13px] text-mute">{l}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]" role="img" aria-label={`${l}: ${fmtScore(avg)} de 5, ${n} notas`}>
              <div className="h-full rounded-full bg-accent" style={{ width: `${(avg / 5) * 100}%` }} />
            </div>
            <span className="w-8 text-right text-[13px] tabular-nums">{fmtScore(avg)}</span>
          </div>
        )
      })}
      {again && again[1] > 0 && <p className={cx('text-[13px] text-mute', rows.length > 0 && 'mt-2 border-t border-line pt-2')}><span className="text-ink">{Math.round((again[0] / again[1]) * 100)}%</span> voltaria · {again[1]} {again[1] === 1 ? 'resposta' : 'respostas'}</p>}
    </div>
  )
}
