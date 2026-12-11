import { AnimatePresence, motion } from 'motion/react'
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'

type Toast = { id: number; text: string }
const Ctx = createContext<(text: string) => void>(() => {})
export const useToast = () => useContext(Ctx)

export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const push = useCallback((text: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text }])
    setTimeout(() => dismiss(id), 2600)
  }, [dismiss])
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none absolute inset-x-0 top-4 z-[60] sm:top-14 flex flex-col items-center gap-2 px-4">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              /* desce do topo com mola, como as notificações do iOS; um peteleco pra cima dispensa antes da hora */
              initial={{ opacity: 0, y: -48, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -48, scale: 0.96 }}
              transition={{ type: 'spring', visualDuration: 0.4, bounce: 0.22 }}
              drag="y"
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.8, bottom: 0.1 }}
              onDragEnd={(_, info) => { if (info.offset.y < -20 || info.velocity.y < -300) dismiss(t.id) }}
              className="pointer-events-auto flex touch-none items-center gap-2 rounded-full border border-line bg-surface-2/90 px-4 py-2.5 text-sm shadow-2xl backdrop-blur-xl"
            >
              <span className="grid size-5 place-items-center rounded-full bg-accent text-accent-ink"><Check size={12} strokeWidth={3} /></span>
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  )
}
