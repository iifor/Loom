import { LOOM_SESSION_ADDRESS_PREFIX } from '../../../../shared/agent-session/identity/loom-session-address-prefix'

/** Format bare ids as session addresses (NULL stays NULL); never strip addresses and risk matching handles or Runs. */
export function loomSessionAddressSql(loomSessionIdSql: string): string {
  return `('${LOOM_SESSION_ADDRESS_PREFIX}' || ${loomSessionIdSql})`
}

/** The bare id a session address names, NULL for anything else; comparing ids lets the id index serve. */
export function loomSessionIdOfAddressSql(addressSql: string): string {
  return `(CASE WHEN substr(${addressSql}, 1, ${LOOM_SESSION_ADDRESS_PREFIX.length}) = '${LOOM_SESSION_ADDRESS_PREFIX}'
    THEN substr(${addressSql}, ${LOOM_SESSION_ADDRESS_PREFIX.length + 1}) END)`
}
