import type zh from '../zh/companion'

export default {
  recent: 'Recent activity',
  move: 'Drag to move',
  restore: 'Back to workspace',
  close: 'Close recent activity',
  dismiss: 'Dismiss bubble',
  task: 'View task',
  active: '{count} active',
  waiting: '{count} waiting',
  empty: 'New task updates will appear here.',
  test: 'Test',
  info: 'Test info bubble',
  success: 'Test success bubble',
  failure: 'Test failure bubble',
  enable: 'Enable alerts',
  snooze: 'Pause for 15 min',
  resume: 'Resume alerts',
  muted: 'Paused until',
  off: 'Alerts off'
} satisfies Record<keyof typeof zh, string>
