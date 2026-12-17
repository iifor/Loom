import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ParsedPipelineBrief } from '../../shared/pipelines/pipeline-brief'
import type {
  PipelineDeliveryConfig,
  PipelineDeliveryResult
} from '../../shared/pipelines/pipeline-delivery'
import { PipelineStore } from './pipeline-store'

const DELIVERY: PipelineDeliveryConfig = {
  place: { kind: 'folder' },
  flowId: null,
  capabilityIds: [],
  maxSendBacks: 2,
  maxHours: 3
}
const HOUR = 3_600_000
const result = (digest: string): PipelineDeliveryResult => ({
  summary: 's',
  acceptance: [],
  evidence: [],
  files: [],
  code: null,
  sendBacks: 0,
  risks: [],
  digest
})
const brief = (title: string, changes: Partial<ParsedPipelineBrief> = {}): ParsedPipelineBrief => ({
  title,
  kinds: ['code'],
  goal: 'g',
  scope: ['s'],
  outOfScope: [],
  acceptance: ['a'],
  priority: 'medium',
  priorityReason: 'r',
  schedule: '',
  disputes: [],
  evidence: [1],
  dependsOn: [],
  ...changes
})

let folder: string
let store: PipelineStore
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'loom-deliveries-'))
  store = PipelineStore.open(join(folder, 'pipelines.sqlite'))
})
afterEach(() => {
  store.close()
  rmSync(folder, { recursive: true, force: true })
})

function confirmed(briefs: ParsedPipelineBrief[]): string {
  const { id } = store.create({
    name: 'n',
    goal: 'g',
    schedule: null,
    minNewItems: 1,
    collect: { capabilityId: 'c', params: {} },
    discussion: { kind: 'group', groupId: 'g' },
    delivery: DELIVERY,
    release: null
  })
  const cycle = store.startCycle(id)
  store.finishCollect(cycle.id, { summary: '', items: [{ id: 'a', text: 't' }] }, () => 1)
  store.finishDiscussion(cycle.id, { briefs, reason: '' })
  store.confirm(
    cycle.id,
    store.briefs(cycle.id).map(({ uid, version }) => ({ uid, version })),
    'desktop'
  )
  return id
}
const next = (pipelineId: string, now?: number) =>
  store.startNextDelivery(pipelineId, DELIVERY, now)

describe('PipelineStore deliveries', () => {
  it('works on one at a time, by priority, and holds one back until what it follows is accepted', () => {
    const id = confirmed([
      brief('base', { priority: 'low' }),
      brief('urgent but after base', { priority: 'high', dependsOn: [1] }),
      brief('middle')
    ])
    const middle = next(id)!
    expect([middle.title, middle.status, middle.attempt]).toEqual(['middle', 'working', 1])
    expect(next(id)).toBeNull()
    store.close()
    store = PipelineStore.open(join(folder, 'pipelines.sqlite'))
    expect(store.workingDeliveries().map((entry) => entry.id)).toEqual([middle.id])
    store.deliveryDone(middle.id, result('m'))
    const base = next(id)!
    expect(base.title).toBe('base')
    store.deliveryDone(base.id, result('b'))
    expect(next(id)).toBeNull()
    store.acceptDelivery(base.id, 'b', 'desktop')
    expect(next(id)?.title).toBe('urgent but after base')
  })

  it('accepts only the result shown, and ignores a late one', () => {
    const id = confirmed([brief('one')])
    const { id: work } = next(id)!
    expect(store.deliveryDone(work, result('first'))).toBe(true)
    expect(store.deliveryDone(work, result('late'))).toBe(false)
    expect(
      store.deliveryFailed(work, { failure: { code: 'pipelineDeliveryStalled' }, detail: null })
    ).toBe(false)
    expect(() => store.acceptDelivery(work, 'late', 'desktop')).toThrow()
    store.requeueDelivery(work, 'smaller', 'desktop')
    expect(() => store.acceptDelivery(work, 'first', 'desktop')).toThrow()
    expect(next(id)?.attempt).toBe(2)
    store.deliveryDone(work, result('second'))
    expect(() => store.acceptDelivery(work, 'first', 'desktop')).toThrow()
    expect(store.acceptDelivery(work, 'second', 'desktop').status).toBe('accepted')
    expect(
      store.attempts(work).map(({ comment, result: made }) => [comment, made?.digest])
    ).toEqual([
      [null, 'first'],
      ['smaller', 'second']
    ])
    expect(() => store.dropDelivery(work, 'desktop')).toThrow()
  })

  it('takes a requirement that must change back to one discussion, and never works on it unconfirmed', () => {
    const id = confirmed([brief('one')])
    const work = next(id)!
    expect(store.deliveryNeedsChange(work.id, 'no API')).toBe(true)
    expect(store.delivery(work.id).status).toBe('returned')
    const round = store.startReturnedRound(id)!
    expect([round.status, round.materialCount]).toEqual(['discussing', 0])
    expect(store.startReturnedRound(id)).toBeNull()
    const [open] = store.revisable(round.id)
    expect(open.returnNote).toBe('no API')
    expect(next(id)).toBeNull()
    store.finishDiscussion(round.id, {
      briefs: [brief('one, rewritten', { revises: open.number, evidence: [] })],
      reason: ''
    })
    expect(next(id)).toBeNull()
    store.confirm(round.id, [{ uid: open.uid, version: 2 }], 'desktop')
    const again = next(id)!
    expect([again.title, again.briefVersion, again.id === work.id]).toEqual([
      'one, rewritten',
      2,
      false
    ])
    expect(store.briefAt(open.uid, 1).content.title).toBe('one')
    store.deliveryDone(again.id, result('x'))
    expect(store.startReturnedRound(id)).toBeNull()
  })

  it('does not count time away against the deadline', () => {
    const id = confirmed([brief('one')])
    const start = 1_000_000
    const work = next(id, start)!
    expect(work.deadlineAt).toBe(start + 3 * HOUR)
    expect(store.deliverySeen(work.id, start + 15_000).deadlineAt).toBe(start + 3 * HOUR)
    expect(store.deliverySeen(work.id, start + 15_000 + 8 * HOUR).deadlineAt).toBe(
      start + 11 * HOUR
    )
  })
})
