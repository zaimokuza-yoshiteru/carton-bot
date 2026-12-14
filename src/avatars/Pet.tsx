import { useEffect, useId, useRef, useState } from 'react'
import { Check, Eye, FileVideo, LockKeyhole, Upload, X } from 'lucide-react'
import { Modal } from '../panels'
import { usePromptFocus } from '../focus'
import { messages } from '../i18n'
import zh from '../locales/zh/pet'
import en from '../locales/en/pet'

type Mode = 'idle' | 'working' | 'waiting'
type Clips = Partial<Record<Mode, File>>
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
      const request = !value ? store.get('pet') : value.idle ? store.put(value, 'pet') : store.delete('pet')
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
  title,
  clips,
  commit,
  close
}: {
  title: string
  clips: Clips
  commit: (clips: Clips) => void
  close: () => void
}) {
  const [draft, setDraft] = useState<Clips>(clips)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'checking' | 'saving' | ''>('')
  const [confirming, setConfirming] = useState(false)
  const prompt = usePromptFocus(confirming)
  const [preview, setPreview] = useState<Mode>('idle')
  const defaultInput = useRef<HTMLInputElement>(null)
  const labels = useId()
  const selected = draft[preview] ?? draft.idle
  function cancel() {
    if (busy === 'saving') return
    if (confirming) setConfirming(false)
    else close()
  }
  async function choose(slot: Mode, file?: File) {
    if (!file) return
    setError('')
    if (!file.name.toLowerCase().endsWith('.webm')) return setError(t('file'))
    setBusy('checking')
    const video = document.createElement('video')
    const url = URL.createObjectURL(file)
    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => (video.videoWidth && video.videoHeight ? resolve() : reject())
        video.onerror = () => reject()
        video.src = url
      })
      setDraft({ ...draft, [slot]: file })
      setPreview(slot)
    } catch {
      setError(t('play'))
    } finally {
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
      setBusy('')
    }
  }
  async function persist(next: Clips) {
    setBusy('saving')
    setError('')
    try {
      await storage(next)
      commit(next)
    } catch {
      setError(t('storage'))
    } finally {
      setBusy('')
    }
  }
  return (
    <Modal title={title} close={cancel}>
      <div className="pet-setup">
        <div inert={confirming || !!busy}>
          <p>{t('help')}</p>
          <div className="pet-preview">
            {selected ? (
              <>
                <PetVideo file={selected} />
                <span role="status">
                  {t(preview)}
                  {!draft[preview] && ' · ' + t('fallback')}
                </span>
              </>
            ) : (
              <button onClick={() => defaultInput.current?.click()}>
                <FileVideo />
                {t('empty')}
              </button>
            )}
          </div>
          {slots.map((slot) => {
            const file = draft[slot]
            const required = slot === 'idle'
            const labelId = labels + slot
            return (
              <div className="clip" key={slot}>
                <span>
                  {t(slot)}
                  {required && <b aria-hidden="true"> *</b>}
                </span>
                <label>
                  {file ? <FileVideo /> : <Upload />}
                  <bdi id={labelId}>{file?.name ?? t(required ? 'choose' : 'fallback')}</bdi>
                  <input
                    ref={required ? defaultInput : null}
                    aria-label={t(slot)}
                    aria-required={required}
                    aria-describedby={labelId}
                    title={file ? t('replace', { slot: t(slot) }) + ' · ' + file.name : t('choose')}
                    type="file"
                    accept="video/webm,.webm"
                    onChange={(event) => {
                      choose(slot, event.target.files?.[0])
                      event.target.value = ''
                    }}
                  />
                </label>
                <button
                  className="square clip-view"
                  title={t('preview', { slot: t(slot) })}
                  aria-label={t('preview', { slot: t(slot) })}
                  aria-pressed={!!selected && preview === slot}
                  disabled={!file && !draft.idle}
                  onClick={() => setPreview(slot)}
                >
                  <Eye />
                </button>
                {file && !required && (
                  <button
                    aria-label={t('remove', { slot: t(slot) })}
                    title={t('remove', { slot: t(slot) })}
                    className="square"
                    onClick={() => {
                      setError('')
                      setDraft({ ...draft, [slot]: undefined })
                      if (!draft.idle && preview === slot) setPreview('idle')
                    }}
                  >
                    <X />
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {error && <p role="alert">{error}</p>}
        {busy ? (
          <p role="status">{t(busy)}</p>
        ) : confirming ? (
          <p role="alert">{t('confirm')}</p>
        ) : (
          <p className="clip-local">
            <LockKeyhole />
            {t('local')}
          </p>
        )}
        <div className="clip-actions">
          {confirming ? (
            <>
              <button ref={prompt.cancel} onClick={cancel} disabled={!!busy}>
                {t('keep')}
              </button>
              <button className="clip-delete" disabled={!!busy} onClick={() => persist({})}>
                {t('delete')}
              </button>
            </>
          ) : (
            <>
              {clips.idle && (
                <button
                  ref={prompt.trigger}
                  className="clip-remove"
                  disabled={!!busy}
                  onClick={() => {
                    setError('')
                    setConfirming(true)
                  }}
                >
                  {t('removeAll')}
                </button>
              )}
              <button onClick={cancel} disabled={busy === 'saving'}>
                {t('cancel')}
              </button>
              <button className="primary" disabled={!draft.idle || !!busy} onClick={() => persist(draft)}>
                <Check />
                {t('save')}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
