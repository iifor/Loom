import type { SshTarget, SshConnectionState } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { SshConnection } from './ssh-connection'
import type { SshConnectionCallbacks } from './ssh-connection-callbacks'
export type SshConnectionManager = {
  setCallbacks(callbacks: SshConnectionCallbacks): void
  connect(
    target: SshTarget,
    options?: {
      probe?: boolean
    }
  ): Promise<SshConnection>
  disconnect(targetId: string): Promise<void>
  disconnectConnection(
    targetId: string,
    conn: SshConnection,
    options?: {
      quiet?: boolean
    }
  ): Promise<void>
  hasCachedCredential(target: SshTarget): boolean
  reconnect(targetId: string): Promise<void>
  retryStalledReconnects(): string[]
  getConnection(targetId: string): SshConnection | undefined
  getState(targetId: string): SshConnectionState | null
  getAllStates(): Map<string, SshConnectionState>
  disconnectAll(): Promise<void>
}
