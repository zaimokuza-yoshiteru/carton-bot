import type { ReactNode } from 'react'

type Props = {
  title: string
  hint: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}

export function ActivityPage({ title, hint, actions, children, className }: Props) {
  return (
    <div role="main" className="activity-page" aria-labelledby="page-start">
      <div className={className ? 'activity-wrap ' + className : 'activity-wrap'}>
        <div className="activity-heading">
          <div>
            <h1 id="page-start" tabIndex={-1} data-focus-anchor>
              {title}
            </h1>
            <p>{hint}</p>
          </div>
          {actions}
        </div>
        {children}
      </div>
    </div>
  )
}
