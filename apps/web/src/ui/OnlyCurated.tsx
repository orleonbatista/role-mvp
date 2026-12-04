import { useState } from 'react'
import { BadgeCheck } from 'lucide-react'
import { Chip } from './primitives'

/* "Só curados": a busca usa só lugares que a comunidade aprovou (sem Google nem OpenStreetMap).
   A escolha vale pra todas as buscas do aparelho até a pessoa desligar. */
const KEY = 'role.onlyCurated'
const read = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }

export function useOnlyCurated() {
  const [on, setOn] = useState(read)
  const set = (v: boolean) => { setOn(v); try { v ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY) } catch { /* */ } }
  return [on, set] as const
}

export function OnlyCuratedChip({ on, onChange, className }: { on: boolean; onChange: (v: boolean) => void; className?: string }) {
  return (
    <Chip active={on} onClick={() => onChange(!on)} className={className}>
      <span className="inline-flex items-center gap-1.5"><BadgeCheck size={14} />Só curados</span>
    </Chip>
  )
}
