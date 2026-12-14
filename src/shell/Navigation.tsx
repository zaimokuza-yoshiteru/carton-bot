import {
  ArrowRight,
  Boxes,
  ChartNoAxesColumn,
  FlaskConical,
  History,
  LayoutDashboard,
  MessagesSquare,
  Workflow,
  type LucideIcon
} from 'lucide-react'
import { chatLanding } from '../assistant'
import { hasAssistant, monitoring } from '../monitor'
import { messages } from '../i18n'
import zh from '../locales/zh/app'
import en from '../locales/en/app'

const t = messages(zh, en)
export type Page = 'workspace' | 'chat' | 'automation' | 'usage'
type Props = {
  page: Page
  replay: boolean
  simulation: boolean
  navigate: (page: Page) => void
  history: () => void
  directory: () => void
}

export function Navigation({ page, replay, simulation, navigate, history, directory }: Props) {
  function link(destination: Page, Icon: LucideIcon) {
    const active = !replay && page === destination
    return (
      <button
        className={active ? 'active' : ''}
        aria-current={active ? 'page' : undefined}
        onClick={() => navigate(destination)}
      >
        <Icon />
        {t(destination)}
      </button>
    )
  }
  return (
    <nav>
      {link('workspace', LayoutDashboard)}
      {hasAssistant && link('chat', MessagesSquare)}
      {chatLanding && link('automation', Workflow)}
      <button disabled={simulation} className={replay ? 'active' : ''} onClick={history}>
        <History />
        {t('history')}
      </button>
      {monitoring && link('usage', ChartNoAxesColumn)}
      <button onClick={directory}>
        <Boxes />
        {t('tools')}
      </button>
    </nav>
  )
}

export function DemoBanner({ open }: { open: () => void }) {
  return (
    <div className="demo-banner">
      <FlaskConical size={16} />
      <strong>{t('preview')}</strong>
      <span>{t('previewHint')}</span>
      <button onClick={open}>
        {t('previewStart')}
        <ArrowRight size={15} />
      </button>
    </div>
  )
}
