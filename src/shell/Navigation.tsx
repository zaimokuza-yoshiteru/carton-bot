import { useLayoutEffect, useRef } from 'react'
import {
  ArrowRight,
  ListFilter,
  SlidersHorizontal,
  X,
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
type SettingsPage = 'preferences' | 'collection' | 'usage' | 'tools'
export type Page = 'workspace' | 'chat' | 'automation' | 'history' | SettingsPage
export function inSettings(page: Page): page is SettingsPage {
  return page === 'preferences' || page === 'collection' || page === 'usage' || page === 'tools'
}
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
    </nav>
  )
}

export function SettingsNavigation({
  page,
  navigate,
  close
}: Pick<Props, 'page' | 'navigate'> & { close: () => void }) {
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (document.activeElement?.matches('.settings-open:focus-visible')) active.current?.focus()
    else if (active.current?.matches(':focus-visible'))
      document.getElementById('page-start')?.focus({ preventScroll: true })
  }, [page])
  function item(destination: SettingsPage, Icon: LucideIcon) {
    const current = page === destination
    return (
      <button
        id={'nav-' + destination}
        ref={current ? active : undefined}
        aria-current={current ? 'page' : undefined}
        onClick={() => navigate(destination)}
      >
        <Icon />
        {t(destination)}
      </button>
    )
  }
  return (
    <div className="settings-bar">
      <div className="settings-links" role="navigation" aria-label={t('settings')}>
        {item('preferences', SlidersHorizontal)}
        {chatLanding && item('collection', ListFilter)}
        {item('tools', Boxes)}
        {monitoring && item('usage', ChartNoAxesColumn)}
      </div>
      <button className="settings-close" title={t('back')} aria-label={t('close')} onClick={close}>
        <X />
      </button>
    </div>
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
