import { useLayoutEffect } from 'react'
import { useSetupGuideProgress } from './use-setup-guide-progress'
import { publishSetupGuideProgress } from './setup-guide-progress-snapshot'

export function SetupGuideProgressObserver(): null {
  const progress = useSetupGuideProgress(true, false, false)

  // This observer already runs for the whole session; sharing its reading spares other surfaces their own checks.
  const { ready, coreDoneCount: done, coreTotal: total } = progress
  useLayoutEffect(() => {
    publishSetupGuideProgress({ ready, done, total })
  }, [ready, done, total])
  useLayoutEffect(() => () => publishSetupGuideProgress(null), [])

  return null
}
