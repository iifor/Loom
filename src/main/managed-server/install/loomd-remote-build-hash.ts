import { LOOMD_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/loomd-distribution/loomd-artifacts'
import { LOOMD_BUILD_HASH_FILENAME } from '../../../shared/remote-runtime/loomd-distribution/loomd-build-identity'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { execLoomdRemote, type LoomdRemoteExecTarget } from './loomd-remote-runtime-control'
import { loomdWindowsSlotOpCommand } from './loomd-remote-windows-node'
import { LOOMD_BUILD_HASH_MARKER as BUILD_HASH_MARKER } from '../host-state/loomd-windows-host-script'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

export async function readRemoteLoomdBuildHash(
  target: LoomdRemoteExecTarget,
  remoteInstallDir: string
): Promise<string> {
  const output = await execLoomdRemote(
    target,
    remoteLoomdBuildHashCommand(target.host, remoteInstallDir)
  )
  const match = output.match(new RegExp(`${BUILD_HASH_MARKER}\\s+([a-fA-F0-9]{16})`, 'u'))
  if (!match?.[1]) {
    throw new Error('Could not verify the installed loomd build hash.')
  }
  return match[1].toLowerCase()
}

export function remoteLoomdBuildHashCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return loomdWindowsSlotOpCommand(host, remoteInstallDir, 'build-hash', [
      joinRemotePath(host, remoteInstallDir, LOOMD_LAUNCHER_FILENAME)
    ])
  }
  const buildHashPath = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, LOOMD_BUILD_HASH_FILENAME)
  )
  const standalonePath = quotePosixShell(joinRemotePath(host, remoteInstallDir, 'loomd'))
  const path = quotePosixShell(joinRemotePath(host, remoteInstallDir, LOOMD_LAUNCHER_FILENAME))
  // Prefer precomputed `.build-hash` for standalone Bun slots (avoids hashing a ~95 MB binary over SSH);
  // fall back to sha256sum/shasum on the launcher or standalone executable.
  return [
    `if [ -f ${standalonePath} ] && [ -r ${buildHashPath} ]; then`,
    `loom_hash=$(tr -d '\\r\\n' < ${buildHashPath});`,
    `case "$loom_hash" in [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) printf '%s %s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$loom_hash"; exit 0;; esac; fi;`,
    `if [ -f ${standalonePath} ] && [ -r ${standalonePath} ]; then loom_target=${standalonePath};`,
    `elif [ -f ${path} ] && [ -r ${path} ]; then loom_target=${path}; else exit 1; fi;`,
    `loom_hash=$(if command -v sha256sum >/dev/null 2>&1; then sha256sum "$loom_target" | awk '{print $1}';`,
    `elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$loom_target" | awk '{print $1}'; fi);`,
    `case "$loom_hash" in [0-9a-fA-F][0-9a-fA-F]*) printf '%s %.16s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$loom_hash";; esac`
  ].join(' ')
}
