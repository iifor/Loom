// Always report available to prevent plaintext fallback; throw on seal/unseal when the key is unavailable.
import type { SecretStore } from '../../../shared/secure-storage/secret-store'
import { sweepStaleRecordStaging } from './loomd-secret-key-record'
import {
  loomdSecretStatePath,
  resolveState,
  type LoomdSecretStorePrepareOptions,
  type StoreState
} from './loomd-secret-key-resolution'
import { openLoomdSecret, sealLoomdSecret } from './loomd-secret-sealing'
import { describeLoomdHostKeyGap } from './loomd-secret-protection-gap'

export type LoomdSecretStore = SecretStore & {
  prepare(options: LoomdSecretStorePrepareOptions): Promise<boolean>
}

export function createLoomdSecretStore(
  log: (message: string) => void = (message) => console.warn(message)
): LoomdSecretStore {
  let state: StoreState = { kind: 'pending' }
  const readyKey = (): Buffer => {
    if (state.kind === 'ready') {
      return state.key
    }
    throw new Error(
      state.kind === 'unavailable'
        ? state.message
        : 'loomd_secret_store_not_prepared — the headless secret store has not loaded its key yet'
    )
  }
  return {
    isEncryptionAvailable: () => state.kind !== 'plaintext',
    encryptString: (plainText) => sealLoomdSecret(readyKey(), plainText),
    decryptString: (cipher) => openLoomdSecret(readyKey(), cipher),
    describeProtectionGap: () => {
      switch (state.kind) {
        case 'ready':
          return state.gap
        case 'unavailable':
          return state.message
        case 'plaintext':
          return state.reason
        case 'pending':
          return "Loom's headless server has not loaded its credential key yet."
      }
    },
    describeSealing: () => {
      switch (state.kind) {
        case 'ready':
          return { kind: 'host-key', warning: state.gap ?? describeLoomdHostKeyGap(false) }
        case 'unavailable':
          return { kind: 'none', reason: state.message }
        case 'plaintext':
          return { kind: 'none', reason: state.reason }
        case 'pending':
          return {
            kind: 'none',
            reason: "Loom's headless server has not loaded its credential key yet."
          }
      }
    },
    async prepare(next) {
      sweepStaleRecordStaging(loomdSecretStatePath(next))
      state = await resolveState(next, log)
      return state.kind === 'ready'
    }
  }
}
