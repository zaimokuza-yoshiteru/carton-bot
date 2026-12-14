import { useLayoutEffect, useRef } from 'react'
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
import { locale, messages } from '../i18n'
import zh from '../locales/zh/app'
import en from '../locales/en/app'

const t = messages(zh, en)
export type Page = 'workspace' | 'chat' | 'automation' | 'history' | 'usage' | 'tools'
type Props = {
  page: Page
  simulation: boolean
  navigate: (page: Page) => void
}

export function Navigation({ page, simulation, navigate }: Props) {
  const language = locale()
  const current = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = current.current
    const nav = button?.parentElement
    if (button && nav && nav.scrollWidth > nav.clientWidth)
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [page, language])

  // After keyboard navigation, the next Tab should reach the new page's controls.
  useLayoutEffect(() => {
    if (current.current?.matches(':focus-visible'))
      document.getElementById('page-start')?.focus({ preventScroll: true })
  }, [page])

  function link(destination: Page, Icon: LucideIcon, disabled = false) {
    const active = page === destination
    return (
      <button
        id={'nav-' + destination}
        ref={active ? current : undefined}
        disabled={disabled}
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
      {link('history', History, simulation)}
      {monitoring && link('usage', ChartNoAxesColumn)}
      {link('tools', Boxes)}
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
