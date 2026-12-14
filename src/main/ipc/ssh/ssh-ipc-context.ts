import type { Store } from '../../persistence/loading-store/store'
import type { SshConnectionManager } from '../../ssh/connection/ssh-connection-manager'
import type { SshPortForwardManager } from '../../ssh/port-forwarding/ssh-port-forward'
import type { LoomRuntimeService } from '../../runtime/loom-runtime'

export let connectionManager: SshConnectionManager | null = null
export let portForwardManager: SshPortForwardManager | null = null
export let persistedStore: Store | null = null
export let currentRuntime: LoomRuntimeService | undefined

export function setConnectionManager(next: SshConnectionManager | null): void {
  connectionManager = next
}

export function setPortForwardManager(next: SshPortForwardManager | null): void {
  portForwardManager = next
}

export function setPersistedStore(next: Store | null): void {
  persistedStore = next
}

export function setCurrentRuntime(next: LoomRuntimeService | undefined): void {
  currentRuntime = next
}
