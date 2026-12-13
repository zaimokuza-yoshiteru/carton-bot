import type { WorkspacePlugin } from '../workspace/team'

// Shared, reviewed source for the desktop and Node hosts. Keep personal settings outside the checkout.
export const team: WorkspacePlugin = {
  tools: [],
  flows: [],
  levels: ['read']
}
