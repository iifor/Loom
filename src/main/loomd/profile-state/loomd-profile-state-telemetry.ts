import type { LoomdProfileStateAuthoritySelection } from '../../../shared/remote-runtime/loomd-distribution/loomd-health-types'

/** Exclude paths, profile IDs and serialized state from fleet telemetry. */
export type { LoomdProfileStateAuthoritySelection }

type LoomdProfileStateTelemetrySink = (line: string) => void

export function formatLoomdProfileStateAuthoritySelected(
  selection: LoomdProfileStateAuthoritySelection
): string {
  // Select fields explicitly so structural typing cannot leak extra runtime data.
  return `[loomd-telemetry] ${JSON.stringify({
    event: 'profile_state_authority_selected',
    backend: selection.backend,
    classification: selection.classification,
    authority_mode: selection.authority_mode,
    runtime: selection.runtime,
    migrated: selection.migrated
  })}`
}

/** Use stderr without desktop dependencies; telemetry failures must not block serving. */
export function emitLoomdProfileStateAuthoritySelected(
  selection: LoomdProfileStateAuthoritySelection,
  sink: LoomdProfileStateTelemetrySink = (line) => console.error(line)
): void {
  try {
    sink(formatLoomdProfileStateAuthoritySelected(selection))
  } catch {}
}
