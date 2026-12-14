import type { Store } from '../../loading-store/store'
import {
  listLoomdMigrationSourceCutovers,
  setLoomdMigrationJournalChangeListener
} from '../cutover-journals/loomd-migration-cutover-journal'

export function installLoomdMigrationScrollbackRetention(
  userDataPath: string,
  store: Pick<Store, 'syncLoomdMigrationScrollbackRetention'>
): void {
  const sync = (path: string): void => {
    try {
      // Retain bytes until durable commit/abort; closed tabs must still upload on retry.
      const pending = listLoomdMigrationSourceCutovers(path).filter(
        (cutover) => cutover.phase === 'source-fenced' || cutover.phase === 'destination-staged'
      )
      store.syncLoomdMigrationScrollbackRetention(pending.map((cutover) => cutover.manifest))
    } catch (error) {
      // An unreadable journal keeps whatever is held; releasing on a guess could lose bytes.
      console.warn('[loomd-migration] Could not sync scrollback retention:', error)
    }
  }
  setLoomdMigrationJournalChangeListener(sync)
  sync(userDataPath)
}
