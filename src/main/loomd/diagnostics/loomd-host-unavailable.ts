// Remember repeatable deployment refusals per app version; host-fixable settings must be reprobed.

export class LoomdHostUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LoomdHostUnsupportedError'
  }
}

export class LoomdArtifactsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LoomdArtifactsUnavailableError'
  }
}

export class LoomdStdioBridgeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LoomdStdioBridgeUnavailableError'
  }
}

export const LOOMD_TUNNEL_UNAVAILABLE_REASON = 'ssh_tunnel_unavailable'
export const LOOMD_WINDOWS_LAUNCH_REFUSED_CODE = 'loomd_windows_launch_refused'
export const LOOMD_WINDOWS_COMMAND_LINE_UNSAFE_CODE = 'loomd_windows_command_line_unsafe'

export type LoomdHostUnavailableReason =
  | 'unsupported_host'
  | 'artifacts_unavailable'
  | 'libc_unidentified'
  | 'runtime_self_test'
  | 'runtime_noexec'
  | 'windows_build_unsupported'
  | 'windows_no_extractor'
  | 'security_software'
  | 'native_preflight'
  | typeof LOOMD_TUNNEL_UNAVAILABLE_REASON

const UNAVAILABLE_BY_ERROR_NAME: Record<string, LoomdHostUnavailableReason> = {
  LoomdHostUnsupportedError: 'unsupported_host',
  LoomdArtifactsUnavailableError: 'artifacts_unavailable',
  LoomdRemoteLaunchUnsupportedError: 'unsupported_host',
  UnidentifiedHostLibcError: 'libc_unidentified',
  RemoteNodeRuntimeSelfTestError: 'runtime_self_test',
  RemoteNodeRuntimeNoexecError: 'runtime_noexec',
  RemoteWindowsBuildUnsupportedError: 'windows_build_unsupported',
  RemoteNodeRuntimeNoExtractorError: 'windows_no_extractor',
  RemoteNodeRuntimeSecurityModifiedError: 'security_software',
  LoomdStdioBridgeUnavailableError: LOOMD_TUNNEL_UNAVAILABLE_REASON,
  LoomdWindowsLaunchRefusedError: 'unsupported_host',
  LoomdWindowsCommandLineError: 'unsupported_host'
}

// Native preflight, PTY self-test and permanent Windows refusals repeat; transient races do not.
const UNAVAILABLE_BY_DEFERRAL_CODE: Record<string, LoomdHostUnavailableReason> = {
  loomd_candidate_preflight_failed: 'native_preflight',
  loomd_activation_pty_self_test_failed: 'native_preflight',
  [LOOMD_WINDOWS_LAUNCH_REFUSED_CODE]: 'unsupported_host',
  [LOOMD_WINDOWS_COMMAND_LINE_UNSAFE_CODE]: 'unsupported_host'
}

// Reprobed on every connect, so fixing or upgrading the host needs no new Loom version.
const FIXABLE_ON_HOST: ReadonlySet<string> = new Set<LoomdHostUnavailableReason>([
  'runtime_noexec',
  'windows_build_unsupported',
  'windows_no_extractor'
])

export function isLoomdHostUnavailableFixableOnHost(reason: string): boolean {
  return FIXABLE_ON_HOST.has(reason)
}

export function loomdCandidateLaunchFailureCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return code === LOOMD_WINDOWS_LAUNCH_REFUSED_CODE ||
    code === LOOMD_WINDOWS_COMMAND_LINE_UNSAFE_CODE
    ? code
    : 'loomd_candidate_launch_failed'
}

export function classifyLoomdHostUnavailable(failure: unknown): LoomdHostUnavailableReason | null {
  if (failure instanceof Error) {
    return UNAVAILABLE_BY_ERROR_NAME[failure.name] ?? null
  }
  if (failure && typeof failure === 'object' && 'code' in failure) {
    const code = failure.code
    return typeof code === 'string' ? (UNAVAILABLE_BY_DEFERRAL_CODE[code] ?? null) : null
  }
  return null
}
