import { track } from '../lib/track'

/* Outros destinos além do WhatsApp/Story: Telegram, Threads e X por link de intenção (abre o app quando instalado,
   a web quando não). Nada de SDK nem conta: o texto e o link chegam preenchidos e editáveis. */
const TARGETS = [
  { id: 'telegram', label: 'Telegram', href: (t: string, u: string) => `https://t.me/share/url?url=${encodeURIComponent(u)}&text=${encodeURIComponent(t)}` },
  { id: 'threads', label: 'Threads', href: (t: string, u: string) => `https://www.threads.net/intent/post?text=${encodeURIComponent(`${t}\n${u}`)}` },
  { id: 'x', label: 'X', href: (t: string, u: string) => `https://x.com/intent/post?text=${encodeURIComponent(t)}&url=${encodeURIComponent(u)}` },
] as const

export function MoreShare({ text, url, context, className }: { text: string; url: string; context: string; className?: string }) {
  return (
    <div className={className ?? 'mt-2 flex items-center justify-center gap-2'}>
      <span className="text-[12px] text-faint">Também em</span>
      {TARGETS.map((t) => (
        <a key={t.id} href={t.href(text, url)} target="_blank" rel="noreferrer" onClick={() => track(`share_${t.id}`, { context })}
          className="inline-flex h-9 items-center rounded-full border border-line px-3.5 text-[13px] text-mute hover:text-ink">{t.label}</a>
      ))}
    </div>
  )
}
