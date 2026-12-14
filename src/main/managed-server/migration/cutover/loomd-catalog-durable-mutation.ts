import type { LoomdMigrationCatalogState } from '../../../../shared/loomd-migration/loomd-migration-manifest'

export async function resolveDurableLoomdCatalogMutation(
  mutate: () => Promise<LoomdMigrationCatalogState>,
  read: () => Promise<LoomdMigrationCatalogState>,
  accepted: (state: LoomdMigrationCatalogState) => boolean
) {
  try {
    return await mutate()
  } catch (mutationError) {
    let observed: LoomdMigrationCatalogState
    try {
      observed = await read()
    } catch {
      throw mutationError
    }
    if (!accepted(observed)) {
      throw mutationError
    }
  }
  // State reads may reflect unflushed mutations; an idempotent acknowledgment proves durability.
  return mutate()
}
