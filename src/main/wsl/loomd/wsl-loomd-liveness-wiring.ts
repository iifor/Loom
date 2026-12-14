/** C7 supplies visible demand; these production probes serve the WSL liveness supervisor. */
import {
  probeThenWatchWslLoomdBridges,
  type WslLoomdBridgeActivity
} from './wsl-loomd-bridge-activity'
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import {
  type LoomdTerminalCensus,
  UNVERIFIABLE_LOOMD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/loomd-lifecycle/loomd-terminal-census'
import { requestLoomdTerminalCensus } from '../../managed-server/lifecycle/loomd-terminal-census-client'
import { subscribeSystemPowerLifecycle } from '../../power/system-power-lifecycle'
import {
  deferUntilWslDistroRunning,
  readSettledConfirmedRunningWslDistros
} from '../discovery/wsl-background-distro-gate'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { readWslGuestIdentity } from '../execution/wsl-guest-process-identity'
import type { WslLoomdConnection } from './wsl-loomd-connection-types'
import type { WslLoomdConnectionManager } from './wsl-loomd-connection'
import { defaultWslLoomdEnvironmentId } from './wsl-loomd-deploy'
import { EXIT_SETTLE_MS } from './wsl-loomd-liveness-evidence'
import { requireConfirmedRunning } from './wsl-loomd-connection-errors'
import { WslLoomdLivenessSupervisor } from './wsl-loomd-liveness-supervisor'
import { createWslLoomdHostTransport } from './wsl-loomd-host-transport'
import { openWslLoomdWatch } from './wsl-loomd-watch'
import { isWslHostIdleStopped } from '../host-lifecycle/wsl-host-idle-stop'

function transportFor(distro: string, environmentId = defaultWslLoomdEnvironmentId(distro)) {
  return createWslLoomdHostTransport({
    target: { kind: 'wsl', id: environmentId, distro, label: distro }
  })
}

/** Every session counts (activation time 0): liveness asks how many survived, not how new. */
function collectWslLoomdCensus(connection: WslLoomdConnection): Promise<LoomdTerminalCensus> {
  const offer = parsePairingCode(connection.pairingOffer)
  return offer
    ? requestLoomdTerminalCensus(pairedRuntimeConnectionFromOffer(offer), 0)
    : Promise.resolve(UNVERIFIABLE_LOOMD_TERMINAL_CENSUS)
}

export function createWslLoomdLivenessSupervisor(options: {
  manager: WslLoomdConnectionManager
  bridgeActivity: WslLoomdBridgeActivity
  holder: WslDistroHolder
  hasUserVisibleWork: (distro: string) => boolean | Promise<boolean>
}): WslLoomdLivenessSupervisor {
  return new WslLoomdLivenessSupervisor({
    manager: options.manager,
    readRunning: ({ distro, exitedAt, probedAfter }) => {
      const settled =
        exitedAt === null || exitedAt === undefined ? undefined : exitedAt + EXIT_SETTLE_MS
      return readSettledConfirmedRunningWslDistros(
        distro,
        probedAfter === undefined ? settled : Math.max(settled ?? -Infinity, probedAfter)
      )
    },
    readIdentity: (distro, loomdPid) => readWslGuestIdentity(transportFor(distro), loomdPid),
    openWatch: (connection) =>
      probeThenWatchWslLoomdBridges(
        () =>
          openWslLoomdWatch(
            transportFor(connection.distro, connection.environmentId),
            connection.remotePort
          ),
        options.bridgeActivity,
        connection.environmentId
      ),
    collectCensus: collectWslLoomdCensus,
    hasUserVisibleWork: options.hasUserVisibleWork,
    // Registered hosts use the default id; the idle-stop close lands before the exit's settle ends.
    wasIdleStopped: (distro) => isWslHostIdleStopped(defaultWslLoomdEnvironmentId(distro)),
    deferUntilRunning: deferUntilWslDistroRunning,
    requireRunning: async (distro) =>
      requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro),
    // Liveness is background work: the holder may re-spawn only into a distro that runs (E9).
    ensureHolder: (distro) =>
      options.holder.ensureHeld(distro, {
        requireRunning: async () =>
          requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro)
      }),
    subscribePower: subscribeSystemPowerLifecycle
  })
}
