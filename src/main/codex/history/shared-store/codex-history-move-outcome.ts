/** How a home's latest pass this run ended, for a home that should be shared. */
export type CodexHistoryMoveOutcome =
  | 'moved'
  | 'busy'
  | 'no_lock_helper'
  | 'refused'
  | 'incomplete'
  | 'failed'
