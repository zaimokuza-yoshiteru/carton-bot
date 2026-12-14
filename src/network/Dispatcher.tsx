import { useState, type Ref } from 'react'
import { Check, Settings2, Upload, X } from 'lucide-react'
import { Grok } from '../avatars/Grok'
import { PetVideo } from '../avatars/Pet'
import { active, last, taskLabel, type Task } from '../core/runtime'
import { workload } from '../core/traffic'
import { units } from '../Toolkits'
import { coords, limit, type Dimensions } from './geometry'
import { t } from './labels'

const actions = [
  'collecting',
  'buildingContext',
  'analyzing',
  'awaitingApproval',
  'runningTool',
  'verifying',
  'archiving'
] as const

// The avatar can replay a step while the queue already shows its final result.
export function dispatchState(
  liveTasks: Task[],
  selectedTask: Task,
  task: Task,
  system: boolean,
  paused: boolean,
  replaying = false
) {
  const current = last(task)
  const activeJobs = liveTasks.filter(active)
  const showingStep = current.sequence !== last(selectedTask).sequence
  const parallel =
    (!system || !task.id) && activeJobs.length > 0 && (activeJobs.length > 1 || !active(selectedTask))

  function description() {
    if (!liveTasks.length) return t('awaitingSource')
    if (paused) return t('paused')
    if (showingStep) return t('replayingAction', { action: t(actions[task.steps[current.index].stage]) })
    if (!activeJobs.length && replaying) return t('stepReplay')
    if (parallel || !task.id) return workload(activeJobs)
    return current.status === 'running' ? t(actions[task.steps[current.index].stage]) : taskLabel(task)
  }
  const moving = parallel
    ? activeJobs.some((item) => last(item).status === 'running')
    : current.status === 'running'

  return { current, moving, status: description(), busy: activeJobs.length > 0 }
}

export function Dispatcher({
  bot,
  bounds: { center, radius, narrow },
  state: { current, status, moving, busy },
  paused,
  pet
}: {
  bot: Ref<SVGGElement>
  bounds: Dimensions
  state: ReturnType<typeof dispatchState>
  paused: boolean
  pet?: File
}) {
  const [spin, setSpin] = useState(0)
  const statusWidth = limit(units(status) * 9 + 44, 116, narrow ? 162 : 188)
  return (
    <g transform={coords(center)} className="command-core" ref={bot}>
      {busy && !paused && (
        <g className="ripples">
          <circle r={radius * 0.81} />
        </g>
      )}
      <g key={pet ? 'pet' : current.eventId + ':' + spin} className={current.status + ' core-pulse'}>
        <circle r={radius * 0.84} className="blast" />
        <g className="turn">
          {pet ? (
            <foreignObject x={-radius} y={-radius} width={radius * 2} height={radius * 2}>
              <PetVideo file={pet} paused={paused} />
            </foreignObject>
          ) : (
            <svg
              x={-radius}
              y={-radius}
              width={radius * 2}
              height={radius * 2}
              className={'character ' + current.status}
            >
              <Grok />
            </svg>
          )}
        </g>
      </g>
      <g transform={coords([0, radius + 21])} className="dispatch-status">
        <rect x={-statusWidth / 2} y="-16" width={statusWidth} height="32" rx="16" />
        {[14, 19, 24].map((offset, index) => (
          <path
            key={offset}
            d={'M' + (offset - statusWidth / 2) + ' -5v10'}
            className={moving ? 'equalize' : ''}
            style={{ animationDelay: -index * 0.32 + 's' }}
          />
        ))}
        <text
          x="12"
          y="6"
          textLength={units(status) * 9 > statusWidth - 44 ? statusWidth - 44 : undefined}
          lengthAdjust="spacingAndGlyphs"
          style={narrow && statusWidth > 116 ? { fontSize: 14 } : undefined}
        >
          {status}
        </text>
      </g>
      <circle
        r={radius * 0.87}
        className="focus-ring"
        role="button"
        tabIndex={0}
        aria-label={t('playWithAvatar')}
        onClick={() => setSpin((value) => value + 1)}
        onPointerDown={(event) => {
          event.preventDefault()
          event.stopPropagation()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setSpin((value) => value + 1)
          }
        }}
      />
    </g>
  )
}

export function AvatarOptions({
  pet,
  idle,
  paused,
  chooseAvatar,
  close,
  configure
}: {
  pet?: File
  idle?: File
  paused: boolean
  chooseAvatar: (id: string) => void
  close: () => void
  configure: () => void
}) {
  return (
    <div className="avatars pop">
      <div className="row">
        <strong>{t('switchAvatar')}</strong>
        <button className="square" aria-label={t('closeAvatars')} onClick={close}>
          <X />
        </button>
      </div>
      <button aria-pressed={!pet} onClick={() => chooseAvatar('grok')}>
        <span className="character">
          <Grok />
        </span>
        {t('inkball')}
        {!pet && <Check />}
      </button>
      <div className="pet-option">
        <button
          aria-pressed={!!pet}
          onClick={() => {
            if (idle) chooseAvatar('pet')
            else configure()
          }}
        >
          {idle ? (
            <span className="character">
              <PetVideo file={idle} paused={paused} />
            </span>
          ) : (
            <span className="pet-add">
              <Upload />
            </span>
          )}
          <span>
            {t('petName')}
            <small>{idle ? t('localAnimation') : t('importMedia')}</small>
          </span>
          {pet && <Check />}
        </button>
        {idle && (
          <button
            className="square"
            aria-label={t('configurePet')}
            title={t('configurePet')}
            onClick={configure}
          >
            <Settings2 />
          </button>
        )}
      </div>
    </div>
  )
}
