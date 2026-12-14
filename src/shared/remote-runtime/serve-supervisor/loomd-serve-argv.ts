/** Share the CLI’s exact Electron --serve-* and plain loomd argv with runtime tests; flags previously vanished at this boundary (#30120). */
export type ServeLoomAppArgs = {
  json?: boolean
  port?: string | null
  bind?: string | null
  pairingAddress?: string | null
  noPairing?: boolean
  grantDesktopControl?: boolean
  allowPublic?: boolean
  refusePublic?: boolean
  recipeJson?: boolean
  projectRoot?: string | null
  /** Starts Electron serve despite a remembered macOS startup abort in this environment. */
  force?: boolean
  /** Restart the server under a service manager instead of exiting with it; never inferred. */
  supervise?: boolean
}

/** Serialize optional serve flags for either the CLI or Electron's internal argv form. */
export function serveOptionArgs(args: ServeLoomAppArgs, prefix: '--' | '--serve-'): string[] {
  return [
    ...(args.json ? [`${prefix}json`] : []),
    ...(args.port ? [`${prefix}port`, args.port] : []),
    ...(args.bind ? [`${prefix}bind`, args.bind] : []),
    ...(args.pairingAddress ? [`${prefix}pairing-address`, args.pairingAddress] : []),
    ...(args.noPairing ? [`${prefix}no-pairing`] : []),
    ...(args.grantDesktopControl ? [`${prefix}grant-desktop-control`] : []),
    ...(args.allowPublic ? [`${prefix}allow-public`] : []),
    ...(args.refusePublic ? [`${prefix}refuse-public`] : []),
    ...(args.recipeJson && args.projectRoot
      ? [`${prefix}recipe-json`, `${prefix}project-root`, args.projectRoot]
      : [])
  ]
}

/** `bindHost` exists for tests, which must not listen on every interface. */
export function loomdServeArgs(
  args: ServeLoomAppArgs,
  webClientRoot?: string,
  bindHost = '0.0.0.0'
): string[] {
  const { bind, ...options } = args
  return [
    '--bind',
    bind ?? bindHost,
    ...serveOptionArgs(options, '--'),
    ...(webClientRoot ? ['--web-client-root', webClientRoot] : [])
  ]
}
