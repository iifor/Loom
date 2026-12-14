// A startLoomd test that fails partway must not leave latches closed: later tests in the worker would wait 10 s.
import { afterEach } from 'vitest'
import { _resetLoomdFeatureReadinessForTests } from '../../../../src/main/runtime/rpc/startup/loomd-readiness'

afterEach(() => {
  _resetLoomdFeatureReadinessForTests()
})
