// Values for the credentials scripts name: sealed by this host's keychain, never sent to a
// client or an agent, and only handed to the trusted script that names them: a collector as it reads,
// a release script as it changes what is live.
import { readFile } from 'node:fs/promises'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { errorMessage } from '../../shared/errors/error-message'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'
import {
  sealProjectSecretString,
  unsealProjectSecretString
} from '../credentials/project-secrets/project-secret-sealing'

type Sealed = Map<string, Map<string, string>>

/** Shorter values would blank out ordinary words. */
const REDACT_FROM = 4

export class PipelineCredentials {
  constructor(private readonly path: string) {}

  private async read(): Promise<Sealed> {
    const raw = await readFile(this.path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return '{}'
      }
      throw error
    })
    const parsed: Record<string, Record<string, string>> = JSON.parse(raw)
    return new Map(
      Object.entries(parsed).map(([id, values]) => [id, new Map(Object.entries(values))])
    )
  }

  /** The names that have a value; the values stay here. */
  async saved(capabilityId: string): Promise<string[]> {
    return [...((await this.read()).get(capabilityId)?.keys() ?? [])]
  }

  async set(capabilityId: string, name: string, value: string | null): Promise<void> {
    await inCredentialFileOrder(this.path, async () => {
      const all = await this.read()
      const values = all.get(capabilityId) ?? new Map<string, string>()
      if (value === null) {
        values.delete(name)
      } else {
        values.set(
          name,
          await sealProjectSecretString(value).catch((error: unknown) => {
            throw new BotFailureError('pipelineCredentialNotSaved', { reason: errorMessage(error) })
          })
        )
      }
      all.set(capabilityId, values)
      const plain = Object.fromEntries([...all].map(([id, each]) => [id, Object.fromEntries(each)]))
      await stageCredentialFile(this.path, JSON.stringify(plain), { durable: true })
    })
  }

  async values(
    capabilityId: string,
    names: readonly string[]
  ): Promise<{ values: Record<string, string>; missing: string | null }> {
    const sealed = names.length > 0 ? (await this.read()).get(capabilityId) : undefined
    const values: Record<string, string> = {}
    for (const name of names) {
      const cipher = sealed?.get(name)
      if (cipher === undefined) {
        return { values: {}, missing: name }
      }
      values[name] = unsealProjectSecretString(cipher)
    }
    return { values, missing: null }
  }
}

/** `value` with every credential in its text blanked, since a script may print what it was given. */
export function redactCredentials<T>(value: T, credentials: Record<string, string>): T {
  const secrets = Object.values(credentials)
    .filter((secret) => secret.length >= REDACT_FROM)
    .toSorted((a, b) => b.length - a.length)
  const clean = (part: unknown): unknown => {
    if (typeof part === 'string') {
      return secrets.reduce((text, secret) => text.replaceAll(secret, '••••'), part)
    }
    if (Array.isArray(part)) {
      return part.map(clean)
    }
    if (part && typeof part === 'object') {
      return Object.fromEntries(Object.entries(part).map(([key, entry]) => [key, clean(entry)]))
    }
    return part
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only strings change, and to strings.
  return clean(value) as T
}
