// Compatibility entry for integrations that already import team and its options here.
// Bootstrap code imports settings directly so the isolated demo never evaluates a team module.
export { team } from '../team'
export { personalSettings, saveApproval, type WorkspacePlugin } from './settings'
