import {
  DELEGATED_RUNTIME_DEVICE_SYNC_MAX_CLIENTS,
  type DelegatedClient
} from '../../../shared/remote-runtime/pairing/delegated-runtime-device-contract'
import { RemoteRuntimeClientError } from '../../../shared/remote-runtime/remote-runtime-client-error'
import { syncDelegatedClientGrants, type DelegatedClientGrants } from './delegated-client-grants'
import type { MobileDesktopRelayHost, MobileDesktopRelayHosts } from './mobile-desktop-relay-hosts'
import type { RelayedPhoneServers } from './relayed-phone-servers'

type GrantsEntry = {
  // The clients this sync sent. Syncs to one server go out in order, so once the newest answers,
  // the server holds no other phone of this desktop.
  sent: ReadonlySet<string>
  promise: Promise<DelegatedClientGrants>
  settled: boolean
  result?: DelegatedClientGrants
}

/** Null when the client list cannot be read: sending it as empty would revoke every phone.
 *  Per server: relayed desktop/web clients are listed only for the WSL hosts they reached. */
export type ListRelayedPhones = (environmentId: string) => readonly DelegatedClient[] | null

/** Each server's delegated phone grants, synced once per fence and shared by racing clients.
 *  A phone dropped here reaches every server that may hold it: now if in contact, else on return. */
export class DelegatedClientGrantCache {
  private readonly entries = new Map<string, GrantsEntry>()
  // Last contact per server; unknown until its first status.
  private readonly inContact = new Map<string, boolean>()
  // One revocation check runs per server; a trigger during it runs it once more after.
  private readonly checking = new Set<string>()
  private readonly checkAgain = new Set<string>()
  private readonly stopContactWatch: () => void

  constructor(
    private readonly hosts: MobileDesktopRelayHosts,
    private readonly listPhones: ListRelayedPhones,
    private readonly servers: RelayedPhoneServers
  ) {
    const stopContact = hosts.onStatusChanged((contact) => {
      // WSL's bulk status call carries no contact: a recorded server not yet synced this launch is
      // checked, so a restart drops the children it no longer relays on first contact.
      if (!contact) {
        void this.servers.list().then((ids) => {
          for (const id of ids.filter((recorded) => !this.entries.has(recorded))) {
            // Its readiness is unknown here; a stopped host just fails the check, never starts.
            this.inContact.delete(id)
            this.check(id)
          }
        })
        return
      }
      const wasInContact = this.inContact.get(contact.environmentId) === true
      this.inContact.set(contact.environmentId, contact.inContact)
      if (contact.inContact && !wasInContact) {
        this.check(contact.environmentId)
      }
    })
    this.stopContactWatch = stopContact
    this.forgetUnconfiguredServers()
  }

  delete(environmentId: string): void {
    this.entries.delete(environmentId)
    this.inContact.delete(environmentId)
  }

  dispose(): void {
    this.stopContactWatch()
    this.entries.clear()
    this.inContact.clear()
  }

  /** Paired clients changed (or became readable): servers that may still hold a dropped phone get
   *  the new list now. Added clients sync on their first relayed request. */
  phonesChanged(): void {
    const checked = new Set<string>()
    for (const [environmentId, entry] of this.entries) {
      const clients = this.listPhones(environmentId)
      if (!clients) {
        return
      }
      const listed = new Set(clients.map((phone) => phone.clientKey))
      if ([...entry.sent].some((clientKey) => !listed.has(clientKey))) {
        checked.add(environmentId)
        this.check(environmentId)
      }
    }
    // Recorded servers with no answer here: a failed sync, or contact before clients were readable.
    void this.servers.list().then((environmentIds) => {
      for (const environmentId of environmentIds) {
        const entry = this.entries.get(environmentId)
        if (!checked.has(environmentId) && (!entry || entry.result?.kind === 'update-needed')) {
          this.check(environmentId)
        }
      }
    })
  }

  /** `clientKey: null` accepts any answered sync; a client the sync never asked about re-syncs. */
  get(host: MobileDesktopRelayHost, clientKey: string | null): Promise<DelegatedClientGrants> {
    const cached = this.entries.get(host.environmentId)
    if (cached && !cached.settled) {
      // A phone paired since that sync went out was not asked about: look again once it answers.
      return cached.promise.then((grants) =>
        grants.fence === host.fence &&
        (grants.kind !== 'ready' || clientKey === null || grants.asked.has(clientKey))
          ? grants
          : this.get(host, clientKey)
      )
    }
    const answered =
      cached?.result?.kind === 'ready' &&
      cached.result.fence === host.fence &&
      (clientKey === null || cached.result.asked.has(clientKey))
    // Never cache update-needed: in-place server upgrades must work without re-pairing.
    return answered && cached.result ? Promise.resolve(cached.result) : this.sync(host)
  }

  // Whether the server may hold a client no longer listed. Unknown servers hold one only if recorded.
  private async needsSync(environmentId: string): Promise<boolean> {
    const clients = this.listPhones(environmentId)
    // Out of contact: the check on its return covers it.
    if (!clients || this.inContact.get(environmentId) === false) {
      return false
    }
    const entry = this.entries.get(environmentId)
    // An older server answered nothing about clients; one upgraded in place is checked again.
    if (!entry || entry.result?.kind === 'update-needed') {
      return await this.servers.has(environmentId)
    }
    const listed = new Set(clients.map((phone) => phone.clientKey))
    return [...entry.sent].some((clientKey) => !listed.has(clientKey))
  }

  private check(environmentId: string): void {
    if (this.checking.has(environmentId)) {
      this.checkAgain.add(environmentId)
      return
    }
    this.checking.add(environmentId)
    void this.runChecks(environmentId)
  }

  private async runChecks(environmentId: string): Promise<void> {
    try {
      do {
        this.checkAgain.delete(environmentId)
        try {
          if (await this.needsSync(environmentId)) {
            const host = await this.hosts.resolve(environmentId)
            // A relayed request may have sent the list while this resolved the server.
            if (host && (await this.needsSync(environmentId))) {
              await this.sync(host)
            }
          }
        } catch {
          // Unreachable: the server stays recorded, so its return or the next change retries.
        }
      } while (this.checkAgain.has(environmentId))
    } finally {
      // Same continuation as the last check-again read, so no trigger lands in between.
      this.checking.delete(environmentId)
      this.checkAgain.delete(environmentId)
    }
  }

  private sync(host: MobileDesktopRelayHost): Promise<DelegatedClientGrants> {
    const clients = this.listPhones(host.environmentId)
    if (!clients) {
      return Promise.reject(
        new RemoteRuntimeClientError(
          'remote_runtime_unavailable',
          'This computer cannot read its paired clients right now.'
        )
      )
    }
    const { environmentId } = host
    const sent = new Set(
      clients.slice(0, DELEGATED_RUNTIME_DEVICE_SYNC_MAX_CLIENTS).map((phone) => phone.clientKey)
    )
    const previous = this.entries.get(environmentId)?.promise.catch(() => undefined)
    const entry: GrantsEntry = {
      sent,
      promise: previous
        ? previous.then(() => this.send(host, clients, sent))
        : this.send(host, clients, sent),
      settled: false
    }
    this.entries.set(environmentId, entry)
    entry.promise.then(
      (result) => {
        entry.settled = true
        entry.result = result
        // Holds none of this desktop's clients now, unless a newer sync went out meanwhile.
        if (
          result.kind === 'ready' &&
          sent.size === 0 &&
          this.entries.get(environmentId) === entry
        ) {
          void this.servers.set(environmentId, false).catch(() => {})
        }
      },
      () => {
        // Unreachability is no answer; the next request, phone change or contact retries.
        if (this.entries.get(environmentId) === entry) {
          this.entries.delete(environmentId)
        }
      }
    )
    return entry.promise
  }

  private send(
    host: MobileDesktopRelayHost,
    clients: readonly DelegatedClient[],
    sent: ReadonlySet<string>
  ): Promise<DelegatedClientGrants> {
    return syncDelegatedClientGrants(this.hosts, host, clients, async () => {
      // Recorded durably first: a client minted there must stay revocable after a restart.
      if (sent.size > 0) {
        await this.servers.set(host.environmentId, true)
      }
    })
  }

  // Once per launch: a server removed since (here or by the CLI) is pruned at the next one.
  private forgetUnconfiguredServers(): void {
    void this.servers
      .list()
      .then(async (recorded) => {
        const { configuredIds } = this.hosts
        if (recorded.length > 0 && configuredIds) {
          await this.servers.retain(async () => new Set(await configuredIds()))
        }
      })
      .catch(() => {})
  }
}
