/** Set by `loom serve` on its loomd child: '1' when a service manager supervises it, '' otherwise. */
export const LOOM_SERVE_SUPERVISED_ENV = 'LOOM_SERVE_SUPERVISED'

/** EX_TEMPFAIL: a supervised loomd had no terminal daemon, so its terminals would die on restart. */
export const LOOMD_EXIT_TERMINALS_NOT_DURABLE = 75
