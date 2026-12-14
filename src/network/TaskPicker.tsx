import { useLayoutEffect, useRef } from 'react'
import { Check, X } from 'lucide-react'
import { last, type Task } from '../core/runtime'
import { signal } from '../core/traffic'
import { t, traceCount } from './labels'

export function TaskPicker({
  title,
  tasks,
  selectedIds,
  focus,
  close
}: {
  title: string
  tasks: Task[]
  selectedIds: ReadonlySet<string>
  focus: (id: string) => void
  close: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  // This popup precedes its trigger in DOM order, so Tab alone cannot reach it.
  useLayoutEffect(() => {
    first.current?.focus({ preventScroll: true })
  }, [])
  // Traffic prioritizes selected tasks. Keep these rows still when selection changes.
  const ordered = [...tasks].sort((a, b) => b.number - a.number)
  return (
    <div className="pop group-pop" role="group" aria-label={title}>
      <div className="row">
        <strong>
          {title} · {traceCount(tasks.length)}
        </strong>
        <button className="square" aria-label={t('closeTasks')} onClick={close}>
          <X />
        </button>
      </div>
      {ordered.map((item, index) => (
        <button
          key={item.id}
          ref={index === 0 ? first : undefined}
          aria-pressed={selectedIds.has(item.id)}
          onClick={() => focus(item.id)}
        >
          <i style={{ background: signal(item) }} />
          <code>{item.id}</code>
          {last(item).title}
          {selectedIds.has(item.id) && <Check />}
        </button>
      ))}
    </div>
  )
}
