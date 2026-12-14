import { loomSessionAddressSql } from '../loom-session-address-sql'
import type { LoomSessionId } from '../../../../../shared/agent-session/identity/loom-session-address'
import type { RunRow } from '../orchestration-records'

type RunCoordinatorLoomSessionFields = Pick<
  RunRow,
  'coordinator_loom_session_id' | 'coordinator_loom_session_id_generation' | 'consumer_generation'
>

/** Count a coordinator session id only at its stamped consumer generation; older writers bump generation without clearing it. */
export function currentRunCoordinatorLoomSessionId(
  run: RunCoordinatorLoomSessionFields
): LoomSessionId | null {
  return run.coordinator_loom_session_id_generation === run.consumer_generation
    ? run.coordinator_loom_session_id
    : null
}

/** The same rule in SQL, for a `runs` row named `row` (a table name, alias, or `NEW`). */
export function currentRunCoordinatorLoomSessionIdSql(row: string): string {
  return `(CASE WHEN ${row}.coordinator_loom_session_id_generation = ${row}.consumer_generation
    THEN ${row}.coordinator_loom_session_id END)`
}

/** The coordinator's `loom_session_id:<id>` address in SQL; NULL when it has no current Loom session id. */
export function currentRunCoordinatorSessionAddressSql(row: string): string {
  return loomSessionAddressSql(currentRunCoordinatorLoomSessionIdSql(row))
}
