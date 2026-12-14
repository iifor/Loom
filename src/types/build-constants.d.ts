// CI release builds substitute telemetry credentials; contributor builds use null and console-mirror only.
// No runtime env fallback: shell exports must not enable telemetry transmission.
declare const LOOM_BUILD_IDENTITY: 'stable' | 'rc' | null
declare const LOOM_POSTHOG_WRITE_KEY: string | null

// CI supplies the diagnostics token endpoint; null disables upload in contributor builds.
// LOOM_DIAGNOSTICS_TOKEN_URL overrides it for developers testing packaged builds against staging.
declare const LOOM_DIAGNOSTICS_TOKEN_URL: string | null

// Full commit the build was made from (`git rev-parse HEAD`); official skill installs pin to it.
declare const LOOM_BUILD_COMMIT: string
