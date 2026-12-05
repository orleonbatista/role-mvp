import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Sheet } from '../ui/Sheet'
import { Button } from '../ui/primitives'
import { useToast } from '../ui/Toast'
import { ReportButton } from './Report'
import { useProfile } from '../lib/api'
import { track } from '../lib/track'
import { addPlaceVideo, placeVideos, removePlaceVideo } from '../data/remote'

export const TIKTOK_RE = /^https:\/\/(?:www\.|m\.|vm\.|vt\.)?tiktok\.com\//i

/** vídeos do TikTok na ficha: player oficial (iframe tiktok.com/player/v1), só carrega quando aparece na tela */
export function PlaceVideos({ placeId }: { placeId: string }) {
  const q = useQuery({ queryKey: ['place-videos', placeId], queryFn: () => placeVideos(placeId) })
  const me = useProfile().data
  const qc = useQueryClient()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const vids = q.data ?? []
  const mine = vids.find((v) => v.mine)
  async function save() {
    setBusy(true)
    const r = await addPlaceVideo(placeId, url.trim())
    setBusy(false)
    track('tiktok_attached', { ok: !!r })
    if (!r) { toast('Cole o link completo do vídeo (tiktok.com/@perfil/video/…)'); return }
    setOpen(false); setUrl('')
    qc.invalidateQueries({ queryKey: ['place-videos', placeId] })
  }
  if (!vids.length && !me?.onboarded) return null
  return (
    <section className="mt-9">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[13px] uppercase tracking-[0.14em] text-mute">No TikTok</h2>
        {me?.onboarded && <button onClick={() => setOpen(true)} className="inline-flex h-8 items-center gap-1 rounded-full bg-white/[0.06] px-3 text-[12px]"><Plus size={13} />{mine ? 'Trocar meu vídeo' : 'Pôr um vídeo'}</button>}
      </div>
      {vids.length > 0 && (
        <div className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1">
          {vids.map((v) => (
            <figure key={v.id} className="w-[220px] shrink-0 snap-start">
              <iframe title={`Vídeo do TikTok de ${v.by}`} src={`https://www.tiktok.com/player/v1/${v.videoId}?music_info=0&description=0&rel=0`} loading="lazy"
                onLoad={() => track('tiktok_played', { placeId })} className="h-[390px] w-[220px] rounded-[18px] border-0 bg-black" allow="fullscreen; encrypted-media" />
              <figcaption className="mt-1 flex items-center gap-1 text-[11px] text-faint">
                <span className="min-w-0 flex-1 truncate">por {v.mine ? 'você' : v.by}</span>
                {v.mine ? <button className="hit" onClick={async () => { await removePlaceVideo(placeId); qc.invalidateQueries({ queryKey: ['place-videos', placeId] }) }}>tirar</button>
                  : <ReportButton kind="video" id={v.id} />}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {!vids.length && <p className="text-[13px] text-faint">Viu esse lugar num vídeo? Cole o link do TikTok pra galera ver o clima.</p>}
      <Sheet open={open} onClose={() => setOpen(false)}>
        <p className="font-serif text-[26px] leading-tight">Vídeo do TikTok</p>
        <p className="mt-1 text-[13px] text-mute">No TikTok: Compartilhar → Copiar link. Um vídeo por pessoa em cada lugar.</p>
        <input value={url} onChange={(e) => setUrl(e.target.value.slice(0, 300))} inputMode="url" placeholder="https://www.tiktok.com/@perfil/video/…" aria-label="Link do vídeo"
          className="mt-4 h-12 w-full rounded-full border border-line bg-white/[0.03] px-4 text-[14px] outline-none focus:border-accent" />
        <Button size="lg" className="mt-3 w-full" disabled={busy || !TIKTOK_RE.test(url.trim())} onClick={save}>{busy ? 'Salvando…' : 'Pôr na ficha'}</Button>
      </Sheet>
    </section>
  )
}
