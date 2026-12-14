// Main stores isPreview only when true; frame-owned saves must omit false or mutate main’s model.

import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { LOOM_LAYOUT_OWNER_IS_MAIN } from '../../../../../shared/workspace-layout/layout-owner-switch'

export function createdTabPreviewFlag(isPreview: boolean | undefined): Pick<Tab, 'isPreview'> {
  if (!LOOM_LAYOUT_OWNER_IS_MAIN) {
    return { isPreview }
  }
  return isPreview ? { isPreview: true } : {}
}

export function withPreviewEnded(tab: Tab): Tab {
  if (!LOOM_LAYOUT_OWNER_IS_MAIN) {
    return { ...tab, isPreview: false }
  }
  const { isPreview: _ended, ...rest } = tab
  return rest
}
