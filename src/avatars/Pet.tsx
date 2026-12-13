import { useEffect, useRef, useState } from 'react'
import { Check, Upload, X } from 'lucide-react'

type Mode = 'idle' | 'working' | 'waiting'
type Clips = Partial<Record<Mode, File>>
import { messages } from '../i18n'
import zh from '../locales/zh/pet'
import en from '../locales/en/pet'
const t = messages(zh, en)
const slots: Mode[] = ['idle', 'working', 'waiting']

function storage(value?: Clips) {
  return new Promise<Clips>((resolve, reject) => {
    const open = indexedDB.open('carton.characters', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('clips')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const database = open.result
      const transaction = database.transaction('clips', value ? 'readwrite' : 'readonly')
      const store = transaction.objectStore('clips')
      const request = value ? store.put(value, 'pet') : store.get('pet')
      transaction.oncomplete = () => {
        database.close()
        resolve(value ?? request.result ?? {})
      }
      transaction.onabort = () => {
        database.close()
        reject(transaction.error)
      }
    }
  })
}

export function usePet() {
  const [clips, setClips] = useState<Clips>({})
  useEffect(() => {
    let mounted = true
    storage()
      .then((result) => {
        if (mounted) setClips(result)
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])
  return { clips, setClips }
}

export function PetVideo({ file, paused = false }: { file: File; paused?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const element = video.current!
    const url = URL.createObjectURL(file)
    element.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  useEffect(() => {
    const element = video.current!
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    function sync() {
      if (paused || motion.matches || document.hidden) element.pause()
      else element.play().catch(() => {})
    }
    sync()
    motion.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [paused, file])
  return <video className="pet-video" ref={video} muted loop playsInline preload="auto" aria-hidden="true" />
}

export function PetSetup({
  clips,
  commit,
  close
}: {
  clips: Clips
  commit: (clips: Clips) => void
  close: () => void
}) {
  const [draft, setDraft] = useState<Clips>(clips)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<Mode>('idle')
  const selected = draft[preview] ?? draft.idle
  async function choose(slot: Mode, file?: File) {
    if (!file) return
    setError('')
    if (!file.name.toLowerCase().endsWith('.webm')) return setError(t('file'))
    setBusy(true)
    const video = document.createElement('video')
    const url = URL.createObjectURL(file)
    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject()
        video.src = url
      })
      setDraft({ ...draft, [slot]: file })
      setPreview(slot)
    } catch {
      setError(t('play'))
    } finally {
      URL.revokeObjectURL(url)
      setBusy(false)
    }
  }
  async function persist(next: Clips) {
    setBusy(true)
    try {
      await storage(next)
      commit(next)
    } catch {
      setError(t('storage'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="pet-setup">
      <div className="pet-preview">{selected ? <PetVideo file={selected} /> : <Upload />}</div>
      <p>{t('help')}</p>
      {slots.map((slot) => (
        <div className="clip" key={slot}>
          <span>
            {t(slot)}
            {slot === 'idle' ? ' *' : ''}
          </span>
          <label>
            <Upload />
            {draft[slot]?.name ?? t('choose')}
            <input
              aria-label={t(slot)}
              type="file"
              accept="video/webm,.webm"
              disabled={busy}
              onChange={(event) => {
                choose(slot, event.target.files?.[0])
                event.target.value = ''
              }}
            />
          </label>
          {draft[slot] && (
            <button
              aria-label={t('remove', { slot: t(slot) })}
              className="square"
              onClick={() => setDraft({ ...draft, [slot]: undefined })}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      <div className="clip-actions">
        {clips.idle && (
          <button disabled={busy} onClick={() => persist({})}>
            {t('removeAll')}
          </button>
        )}
        <button onClick={close}>{t('cancel')}</button>
        <button className="primary" disabled={!draft.idle || busy} onClick={() => persist(draft)}>
          <Check />
          {t('save')}
        </button>
      </div>
    </div>
  )
}
