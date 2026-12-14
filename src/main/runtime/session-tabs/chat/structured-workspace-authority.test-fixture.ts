import type { LoomRuntimeService } from '../../loom-runtime'

export const availableRevealWorkspace: LoomRuntimeService['prepareStructuredAgentSessionRevealWorkspace'] =
  async () => ({
    current: () => true,
    check: () => {},
    release: Object.assign(() => {}, { isCurrent: () => true })
  })
