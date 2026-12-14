// @loom-isolated-worker -- vi.mock stands in for the deploy's distro hold, recovery and install steps.
// #49559: the launch connect never installs a server, never keeps a distro held for one, and its
// refusal is quiet so the host stays neutral.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoomdHostTransport } from '../../managed-server/install/loomd-host-transport'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { isQuietConnectFailure, WslLoomdNotInstalledError } from './wsl-loomd-connection-errors'
import { wslConnectDeploySpawns } from './wsl-loomd-connect-stop-fence'
import { deployAndLaunchWslLoomd } from './wsl-loomd-deploy'

type Steps = {
  held: 'spawned' | 'adopted'
  active: string | null
  materialize: ReturnType<typeof vi.fn>
}
const steps = vi.hoisted((): Steps => ({
  held: 'spawned',
  active: null,
  materialize: vi.fn(async () => '/tmp/loomd')
}))
vi.mock('./wsl-loomd-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: steps.active }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: steps.held, linuxUser: null, defaultLinuxUser: null }
  })
}))
vi.mock('../../managed-server/lifecycle/loomd-managed-runtime-context', async (original) => ({
  ...(await original<object>()),
  managedLoomdSlot: () => ({})
}))
vi.mock('./wsl-loomd-connect-state-snapshot', () => ({
  wslLoomdConnectStateHints: () => ({ instanceLock: () => undefined })
}))
vi.mock('../../managed-server/activation/loomd-activation-recovery', () => ({
  recoverInterruptedLoomdActivation: async () => ({ outcome: 'none' })
}))
vi.mock('./wsl-loomd-instance-adoption', () => ({
  adoptUnrecordedWslLoomd: async () => ({ outcome: 'none' })
}))
vi.mock('../../loomd/artifact-slots/loomd-artifact-materializer', () => ({
  materializeLoomdArtifact: steps.materialize
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps never use it
const transport = {} as LoomdHostTransport

function holder(): { holder: WslDistroHolder; release: ReturnType<typeof vi.fn> } {
  const release = vi.fn(async () => ({ state: 'none' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusal only releases
  return { holder: { release } as unknown as WslDistroHolder, release }
}

const deploy = (fake: WslDistroHolder) =>
  deployAndLaunchWslLoomd('Ubuntu', {
    holder: fake,
    requireInstalled: true,
    createTransport: () => transport,
    readRegistryId: async () => null
  })

beforeEach(() => {
  steps.held = 'spawned'
  steps.active = null
  steps.materialize.mockClear()
})

describe('launch connect install refusal', () => {
  it('refuses before materializing anything and lets go of the holder it spawned', async () => {
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslLoomdNotInstalledError)
    expect(steps.materialize).not.toHaveBeenCalled()
    expect(fake.release).toHaveBeenCalledWith('Ubuntu')
  })

  it('keeps a holder it only adopted: that one predates this connect', async () => {
    steps.held = 'adopted'
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslLoomdNotInstalledError)
    expect(fake.release).not.toHaveBeenCalled()
  })

  it('is quiet, and rides with a no-boot connect into its deploy options', () => {
    expect(isQuietConnectFailure(new WslLoomdNotInstalledError('Ubuntu'))).toBe(true)
    const spawns = wslConnectDeploySpawns(
      'Ubuntu',
      transport,
      {},
      { requireRunning: async () => true, requireInstalled: true }
    )
    expect(spawns.options.requireInstalled).toBe(true)
    spawns.dispose()
    expect(wslConnectDeploySpawns('Ubuntu', transport, {}, {}).options.requireInstalled).toBe(
      undefined
    )
  })
})

describe('Add progress stages', () => {
  it('never says the distro is starting: an Add reports a real boot before the deploy runs', async () => {
    const onStage = vi.fn()
    await expect(
      deployAndLaunchWslLoomd('Ubuntu', {
        holder: holder().holder,
        requireInstalled: true,
        createTransport: () => transport,
        readRegistryId: async () => null,
        onStage
      })
    ).rejects.toBeInstanceOf(WslLoomdNotInstalledError)
    expect(onStage).not.toHaveBeenCalledWith('starting-distro')
  })
})
