import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PipelineDeliveryConfig } from '../../shared/pipelines/pipeline-delivery'
import type {
  PipelineReleaseConfig,
  PipelineReleaseRisk
} from '../../shared/pipelines/pipeline-release'
import { PipelineStore } from './pipeline-store'

const DELIVERY: PipelineDeliveryConfig = {
  place: { kind: 'project', projectId: 'site' },
  flowId: null,
  capabilityIds: [],
  maxSendBacks: 2,
  maxHours: 3
}
const RELEASE: PipelineReleaseConfig = {
  check: null,
  deploy: { capabilityId: 'deploy', params: {} },
  verify: { kind: 'browser', url: 'https://example.com', steps: 'look' }
}
const RISK: PipelineReleaseRisk = { from: 'script', title: 'drops a table', detail: '', undo: '' }
const FAILURE = { failure: { code: 'pipelineReleaseUnknown' as const }, detail: null }

let folder: string
let store: PipelineStore
const path = () => join(folder, 'pipelines.sqlite')
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'loom-releases-'))
  store = PipelineStore.open(path())
})
afterEach(() => {
  store.close()
  rmSync(folder, { recursive: true, force: true })
})

function pipeline(titles: string[]): string {
  const { id } = store.create({
    name: 'n',
    goal: 'g',
    schedule: null,
    minNewItems: 1,
    collect: { capabilityId: 'c', params: {} },
    discussion: { kind: 'group', groupId: 'g' },
    delivery: DELIVERY,
    release: RELEASE
  })
  const cycle = store.startCycle(id)
  store.finishCollect(cycle.id, { summary: '', items: [{ id: 'a', text: 't' }] }, () => 1)
  const briefs = titles.map((title) => ({
    title,
    kinds: ['code' as const],
    goal: 'g',
    scope: ['s'],
    outOfScope: [],
    acceptance: ['a'],
    priority: 'medium' as const,
    priorityReason: 'r',
    schedule: '',
    disputes: [],
    evidence: [1],
    dependsOn: []
  }))
  store.finishDiscussion(cycle.id, { briefs, reason: '' })
  store.confirm(
    cycle.id,
    store.briefs(cycle.id).map(({ uid, version }) => ({ uid, version })),
    'desktop'
  )
  return id
}

/** A finished result whose release waits for its owner. */
function ready(pipelineId: string, commit: string, risks: PipelineReleaseRisk[] = []) {
  const work = store.startNextDelivery(pipelineId, DELIVERY)!
  store.deliveryDone(work.id, {
    summary: '',
    acceptance: [],
    evidence: [],
    files: [],
    code: { base: 'base', commit, branch: null, files: [] },
    sendBacks: 0,
    risks: [],
    digest: commit
  })
  store.startReleaseChecks(pipelineId, RELEASE)
  const release = store.latestRelease(work.id)!
  store.releaseFound(release.id, {
    summary: '',
    risks,
    live: null,
    prepared: null,
    digest: `d-${commit}`,
    deployHash: 'h'
  })
  store.releaseReady(release.id, null)
  return { work: work.id, release: release.id }
}

const states = ({ work, release }: { work: string; release: string }) => [
  store.delivery(work).status,
  store.release(release).status
]

describe('PipelineStore releases', () => {
  it('goes live only on a yes to what was shown, with its risks allowed', () => {
    const id = pipeline(['one'])
    const one = ready(id, 'c1', [RISK])
    expect(() => store.approveRelease(one.work, 'd-other', true, 'desktop')).toThrow()
    expect(() => store.approveRelease(one.work, 'd-c1', false, 'desktop')).toThrow()
    expect(states(one)).toEqual(['confirming', 'ready'])
    store.approveRelease(one.work, 'd-c1', true, 'desktop')
    expect(states(one)).toEqual(['accepted', 'releasing'])
    expect(() => store.approveRelease(one.work, 'd-c1', true, 'desktop')).toThrow()
    expect(
      store.releaseDeployed(one.release, { status: 'ok', summary: '', restore: 7 }, true)
    ).toBe(true)
    expect(store.liveRelease('site')).toBeNull()
    store.releaseVerified(one.release, { outcome: 'passed', summary: '', checks: [], evidence: [] })
    expect(store.liveRelease('site')?.commit).toBe('c1')
    expect(store.release(one.release).deployed?.restore).toBe(7)
  })

  it('after a restart never resumes a step that changes what is live, but does resume a check', () => {
    const first = ready(pipeline(['one']), 'c1')
    const second = ready(pipeline(['two']), 'c2')
    store.approveRelease(first.work, 'd-c1', false, 'desktop')
    expect(() => store.approveRelease(second.work, 'd-c2', false, 'desktop')).toThrow()
    store.close()
    store = PipelineStore.open(path())
    expect(store.interruptedReleases().map((each) => each.id)).toEqual([first.release])
    expect(store.interruptedReleases()).toEqual([])
    expect(states(first)).toEqual(['failed', 'stuck'])
    expect(store.releaseDeployed(first.release, { status: 'ok', summary: 'late' }, true)).toBe(
      false
    )
    store.approveRelease(second.work, 'd-c2', false, 'desktop')
    store.releaseDeployed(second.release, { status: 'ok', summary: '' }, true)
    expect(store.interruptedReleases()).toEqual([])
    expect(store.releasesIn('checking', 'verifying').map((each) => each.id)).toEqual([
      second.release
    ])
  })

  it('puts back only what is live now, and then releases again only after a new yes', () => {
    const id = pipeline(['one', 'two'])
    const live = (made: { work: string; release: string }, digest: string) => {
      store.approveRelease(made.work, digest, false, 'desktop')
      store.releaseDeployed(made.release, { status: 'ok', summary: '' }, false)
    }
    const one = ready(id, 'c1')
    live(one, 'd-c1')
    const two = ready(id, 'c2')
    live(two, 'd-c2')
    expect(() => store.startRollback(one.work, 'desktop')).toThrow()
    store.startRollback(two.work, 'desktop')
    expect(() => store.requeueDelivery(two.work, 'x', 'desktop')).toThrow()
    store.releaseRolledBack(two.release)
    expect(states(two)).toEqual(['failed', 'rolled_back'])
    expect(store.liveRelease('site')?.commit).toBe('c1')
    store.checkReleaseAgain(two.work, RELEASE, 'desktop')
    expect(store.latestRelease(two.work)?.status).toBe('checking')
    expect(() => store.approveRelease(two.work, 'd-c2', false, 'desktop')).toThrow()
    expect(store.startRollback(one.work, 'desktop').status).toBe('rolling_back')
    store.releaseStuck(one.release, FAILURE)
    store.keepRelease(one.work, 'desktop')
    expect(states(one)).toEqual(['accepted', 'released'])
  })

  it('drops the checks of a result that is sent back, and checks the new one', () => {
    const id = pipeline(['one'])
    const one = ready(id, 'c1')
    store.requeueDelivery(one.work, 'fix', 'loom')
    expect(store.autoSendBacks(one.work)).toBe(1)
    expect(states(one)).toEqual(['queued', 'canceled'])
    expect(() => store.approveRelease(one.work, 'd-c1', false, 'desktop')).toThrow()
    const again = ready(id, 'c2')
    expect(again.work).toBe(one.work)
    expect(states(again)).toEqual(['confirming', 'ready'])
    store.requeueDelivery(one.work, 'mine', 'desktop')
    expect(store.autoSendBacks(one.work)).toBe(0)
  })

  it('clears a preview away only once its release is over, even if making it broke off', () => {
    const id = pipeline(['one'])
    const one = ready(id, 'c1')
    store.requeueDelivery(one.work, 'fix', 'desktop')
    store.startNextDelivery(id, DELIVERY)
    store.deliveryDone(one.work, {
      summary: '',
      acceptance: [],
      evidence: [],
      files: [],
      code: { base: 'base', commit: 'c2', branch: null, files: [] },
      sendBacks: 0,
      risks: [],
      digest: 'c2'
    })
    store.startReleaseChecks(id, RELEASE)
    const { id: release } = store.latestRelease(one.work)!
    store.openPreview(release)
    expect(store.previewsToDiscard()).toEqual([])
    store.close()
    store = PipelineStore.open(path())
    store.releaseBlocked(release, FAILURE)
    expect(store.previewsToDiscard().map((each) => each.id)).toEqual([release])
    store.previewDiscarded(release)
    expect(store.previewsToDiscard()).toEqual([])
  })
})
