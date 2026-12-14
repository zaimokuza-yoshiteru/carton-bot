// Compatibility entry for integrations that already import team and its options here.
// Bootstrap code imports settings directly so the isolated demo never evaluates a team module.
export type { DiagnosticProvider } from './diagnostics'
export type { HistoryProvider, HistoryTask } from '../local/history'
export { team } from '../team'
export { personalSettings, saveApproval, type WorkspacePlugin } from './settings'
