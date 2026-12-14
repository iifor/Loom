/** Use the managed SSH repair gate for refused WSL enrollment: serialize, cap attempts and require the pinned host key. Read new offers inside the local distro. */
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  findWslHostDeployment,
  refreshWslHostPairing
} from '../../../shared/remote-runtime/host-store/runtime-environment-wsl-host-store'
import type { KnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { readActiveManagedLoomdReadiness } from '../../managed-server/lifecycle/loomd-managed-bound-port'
import {
  ManagedLoomdPairingRepairs,
  type ManagedLoomdPairingRepairDeps
} from '../../managed-server/lifecycle/loomd-managed-pairing-repair'

import { LoomdManagedPairingRepairFailedError } from '../../managed-server/lifecycle/loomd-managed-pairing-repair-failure'
import { notifyManagedLoomdPairingRepaired } from '../../managed-server/lifecycle/loomd-managed-pairing-repaired-listener'
import type { WslLoomdHostTarget } from './wsl-loomd-host-target'
import { type WslLoomdHostTransport, createWslLoomdHostTransport } from './wsl-loomd-host-transport'
import type { WslLoomdPairingRecovery } from './wsl-loomd-pairing-identity'

type WslLoomdHostAccess = { target: WslLoomdHostTarget; connection: WslLoomdHostTransport }

export function liveWslLoomdPairingRepairDeps(
  userDataPath: string
): ManagedLoomdPairingRepairDeps<WslLoomdHostAccess> {
  const record = async (environmentId: string) => {
    const found = await findWslHostDeployment(userDataPath, environmentId)
    if (!found) {
      throw new LoomdManagedPairingRepairFailedError('this server is not a WSL host')
    }
    return found
  }
  return {
    resolve: async (environmentId) => await resolveEnvironment(userDataPath, environmentId),
    connect: async (environment: KnownRuntimeEnvironment) => {
      const target: WslLoomdHostTarget = {
        kind: 'wsl',
        id: environment.id,
        distro: (await record(environment.id)).distro,
        label: environment.name
      }
      return { target, connection: createWslLoomdHostTransport({ target }) }
    },
    readReadiness: async (access) => {
      try {
        return await readActiveManagedLoomdReadiness(access)
      } finally {
        access.connection.dispose()
      }
    },
    ports: async (environment) => {
      const found = await findWslHostDeployment(userDataPath, environment.id)
      return found ? { localPort: found.localPort, remotePort: found.remotePort } : null
    },
    refresh: async (environmentId, pairingCode) => {
      const { localPort, remotePort } = await record(environmentId)
      return (
        await refreshWslHostPairing(userDataPath, environmentId, {
          pairingCode,
          localPort,
          remotePort
        })
      ).environment
    },
    repaired: notifyManagedLoomdPairingRepaired,
    now: Date.now
  }
}

/** One gate per desktop, so the cap and a standing failure hold across every WSL connect. */
export function createWslLoomdPairingRecovery(
  userDataPath: string,
  deps: ManagedLoomdPairingRepairDeps<WslLoomdHostAccess> = liveWslLoomdPairingRepairDeps(
    userDataPath
  )
): Omit<WslLoomdPairingRecovery, 'environmentId'> {
  return { repairs: new ManagedLoomdPairingRepairs(deps), resolve: deps.resolve }
}
