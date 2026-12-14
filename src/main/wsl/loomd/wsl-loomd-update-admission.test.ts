import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as RecoverySlotModule from '../../managed-server/activation/loomd-recovery-slot'

const host = vi.hoisted((): { stopped: boolean; wakeError: Error | null } => ({
  stopped: true,
  wakeError: null
}))
vi.mock('../../managed-server/activation/loomd-running-version-adoption', () => ({
  adoptRunningLoomdVersion: async () => {
    throw host.wakeError
  }
}))
vi.mock('../../managed-server/activation/loomd-recovery-slot', async (importOriginal) => ({
  ...(await importOriginal<typeof RecoverySlotModule>()),
  slotProvenStopped: async () => host.stopped
}))
vi.mock('../../managed-server/activation/loomd-activation-record-store', () => ({
  readLoomdActivationRecord: async () => record
}))

import { admitWslLoomdUpdate } from './wsl-loomd-update-admission'
import { LoomdLaunchReadinessError } from '../../managed-server/activation/loomd-active-readiness'
import { emptyLoomdActivationRecord } from '../../managed-server/activation/loomd-activation-record'
import {
  clearLoomdUpdateFailedThisLaunch,
  recordLoomdUpdateFailedThisLaunch
} from '../../managed-server/lifecycle/loomd-managed-update-failure-memory'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

const record = {
  ...emptyLoomdActivationRecord(),
  active: '0.1.0+old',
  activatedAt: '2026-11-01T00:00:00.000Z'
}
const failureHost = { kind: 'wsl', id: 'wsl:ubuntu' } as const

function admit() {
  return admitWslLoomdUpdate({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked wake and stop proof never use the transport.
    slot: { host: getRemoteHostPlatform('linux-x64'), remoteHome: '/home/u' } as never,
    record,
    candidateVersion: '0.1.0+new',
    appVersion: '1.0.0',
    host: failureHost,
    intent: 'connect'
  })
}

afterEach(() => {
  clearLoomdUpdateFailedThisLaunch(failureHost)
})

// A failed update this launch skips the update and wakes the incumbent to keep serving; it may be unstartable (#52171).
describe('admitting a skipped update whose incumbent cannot start', () => {
  const readinessFailure = new LoomdLaunchReadinessError(
    'exited',
    'loomd 0.1.0+old failed its readiness check: The Loom server does not match its launcher'
  )

  it('deploys when the incumbent is proven stopped, so the update re-plans', async () => {
    recordLoomdUpdateFailedThisLaunch(failureHost, { code: 'x', reason: 'earlier failure' })
    host.wakeError = readinessFailure
    host.stopped = true
    await expect(admit()).resolves.toMatchObject({ action: 'deploy', record })
  })

  it('still fails when the incumbent may be running', async () => {
    recordLoomdUpdateFailedThisLaunch(failureHost, { code: 'x', reason: 'earlier failure' })
    host.wakeError = readinessFailure
    host.stopped = false
    await expect(admit()).rejects.toBe(readinessFailure)
  })
})
