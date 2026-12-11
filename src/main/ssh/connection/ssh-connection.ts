import type { SshRemoteFileOptions } from '../file-transfer/ssh-connection-file-transfers'
import type {
  Client as SshClient,
  ClientChannel,
  PseudoTtyOptions,
  SFTPWrapper,
  ShellOptions
} from './remote-transport-types'
import type { SshTarget, SshConnectionState } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { SystemSshBuildArgsOptions } from '../system-transport/system-ssh-args'
import type { SshExecOptions } from './ssh-exec-options'
import type { SshConnectionCallbacks } from './ssh-connection-callbacks'
import type { FileUploadSession } from '../../providers/filesystem/provider-contract'
import type { SshExecChannelOptions } from './channels/ssh-connection-session-channels'
/** The sign-in a connection holds in memory, handed to the connection that replaces it. */
export type SshCachedCredentials = {
  password: string | null
  passphrase: string | null
}
export type SshConnection = {
  getState(): SshConnectionState
  isDisposed(): boolean
  getConnectGeneration(): number
  getClient(): SshClient | null
  usesSystemSshTransport(): boolean
  canRunConcurrentExecCommands(): boolean
  getTarget(): SshTarget
  getHostKeyFingerprint(): string | undefined
  setCallbacks(callbacks: SshConnectionCallbacks): void
  hasCachedCredential(): boolean
  isAwaitingCredential(): boolean
  getReusableCredentials(): SshCachedCredentials | null
  exec(cmd: string, options?: SshExecChannelOptions): Promise<ClientChannel>
  execWithClosedStdin(cmd: string, options?: SshExecOptions): Promise<ClientChannel>
  shell(pty: PseudoTtyOptions, options?: ShellOptions): Promise<ClientChannel>
  sftp(
    options?:
      | AbortSignal
      | {
          signal?: AbortSignal
        }
  ): Promise<SFTPWrapper>
  uploadDirectory(
    localDir: string,
    remoteDir: string,
    options?: SshRemoteFileOptions & {
      signal?: AbortSignal
    }
  ): Promise<void>
  downloadFile(remotePath: string, localPath: string, options?: SshRemoteFileOptions): Promise<void>
  openFileUploadSession(options?: SshRemoteFileOptions): Promise<FileUploadSession>
  writeFile(
    remotePath: string,
    contents: string,
    options?: SshRemoteFileOptions & {
      signal?: AbortSignal
    }
  ): Promise<void>
  writeBuffer(
    remotePath: string,
    contents: Buffer,
    options?: SshRemoteFileOptions & {
      append?: boolean
      exclusive?: boolean
    }
  ): Promise<void>
  connect(): Promise<void>
  reconnect(): Promise<void>
  retryAfterNetworkReturn(nowMs?: number): boolean
  getSystemSshBuildArgsOptions(): SystemSshBuildArgsOptions
  disconnect(options?: { quiet?: boolean }): Promise<void>
}
