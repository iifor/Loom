export function resolveDiagnosticBuildTokenEndpoint(): string | null {
  const endpoint =
    typeof LOOM_DIAGNOSTICS_TOKEN_URL !== 'undefined'
      ? LOOM_DIAGNOSTICS_TOKEN_URL
      : (Reflect.get(globalThis, 'LOOM_DIAGNOSTICS_TOKEN_URL') ?? null)
  return typeof endpoint === 'string' && endpoint.length > 0 ? endpoint : null
}

export function resolveDiagnosticBuildIdentity(): 'stable' | 'rc' | null {
  const ident =
    typeof LOOM_BUILD_IDENTITY !== 'undefined'
      ? LOOM_BUILD_IDENTITY
      : (Reflect.get(globalThis, 'LOOM_BUILD_IDENTITY') ?? null)
  return ident === 'stable' || ident === 'rc' ? ident : null
}

export function resolveDiagnosticTokenEndpoint(): string | null {
  const buildEndpoint = resolveDiagnosticBuildTokenEndpoint()
  // Pin official builds to the support endpoint named by the UI, regardless of user environment.
  if (resolveDiagnosticBuildIdentity()) {
    return buildEndpoint
  }
  const fromEnv = process.env.LOOM_DIAGNOSTICS_TOKEN_URL
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv
  }
  return buildEndpoint
}

export function resolveDiagnosticLoomChannel(): 'stable' | 'rc' | 'dev' {
  const ident = resolveDiagnosticBuildIdentity()
  if (ident === 'stable' || ident === 'rc') {
    return ident
  }
  return 'dev'
}
