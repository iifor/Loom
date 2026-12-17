import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ParsedPipelineBrief } from '../../shared/pipelines/pipeline-brief'
import type { PipelineConfig } from '../../shared/pipelines/pipeline-records'
import { PipelineStore } from './pipeline-store'

const CONFIG: PipelineConfig = {
  name: '个人网站',
  goal: '让访客更容易反馈',
  schedule: null,
  minNewItems: 2,
  collect: { capabilityId: 'read-local-feedback', params: {} },
  discussion: { kind: 'group', groupId: 'g1' },
  delivery: null,
  release: null
}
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
const items = (...ids: string[]) => ids.map((id) => ({ id, text: `text ${id}` }))
const all = (materials: readonly unknown[]) => materials.length

let folder: string
let store: PipelineStore
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'loom-pipelines-'))
  store = PipelineStore.open(join(folder, 'pipelines.sqlite'))
})
afterEach(() => {
  store.close()
  rmSync(folder, { recursive: true, force: true })
})

function reopen(): void {
  store.close()
  store = PipelineStore.open(join(folder, 'pipelines.sqlite'))
}

function discussed(briefs: ParsedPipelineBrief[], ids = ['a', 'b']) {
  const { id } = store.create(CONFIG)
  const cycle = store.startCycle(id)
  store.finishCollect(cycle.id, { summary: '', items: items(...ids) }, all)
  store.finishDiscussion(cycle.id, { briefs, reason: '' })
  return { pipelineId: id, cycleId: cycle.id }
}

describe('PipelineStore', () => {
  it('discusses an item once, and keeps too few waiting across a reopen', () => {
    const { id } = store.create(CONFIG)
    const first = store.startCycle(id)
    const few = store.finishCollect(first.id, { summary: '', items: items('a') }, all)
    expect([few.status, few.outcome, few.waitingCount]).toEqual(['done', 'too_few_items', 1])
    reopen()
    const second = store.startCycle(id)
    store.finishCollect(second.id, { summary: '', items: items('a', 'b', 'c') }, () => 2)
    expect(store.materials(second.id).map((item) => item.itemId)).toEqual(['a', 'b'])
    store.finishDiscussion(second.id, { briefs: [], reason: 'none' })
    const third = store.startCycle(id)
    const left = store.finishCollect(third.id, { summary: '', items: items('a', 'b', 'c') }, all)
    expect([left.outcome, left.waitingCount]).toEqual(['too_few_items', 1])
  })

  it('confirms only the versions shown, and never rewrites a confirmed brief', () => {
    const { pipelineId, cycleId } = discussed([brief('one'), brief('two', { priority: 'high' })])
    const [two, one] = store.briefs(cycleId)
    expect([two.content.title, one.content.title]).toEqual(['two', 'one'])
    expect(() => store.confirm(cycleId, [{ uid: two.uid, version: 2 }], 'desktop')).toThrow()
    expect(store.cycle(cycleId).status).toBe('confirming')
    store.confirm(cycleId, [{ uid: two.uid, version: 1 }], 'desktop')
    expect(() => store.confirm(cycleId, [{ uid: one.uid, version: 1 }], 'desktop')).toThrow()

    const next = store.startCycle(pipelineId)
    store.finishCollect(next.id, { summary: '', items: items('c', 'd') }, all)
    expect(store.revisable(next.id).map((entry) => entry.uid)).toEqual([one.uid])
    store.finishDiscussion(next.id, {
      briefs: [brief('one again', { revises: one.number, evidence: [2] })],
      reason: ''
    })
    const [again] = store.briefs(next.id)
    expect([again.uid, again.version, again.status]).toEqual([one.uid, 2, 'pending'])
    expect(again.evidence.map((item) => [item.cycleNumber, item.text])).toEqual([
      [1, 'text a'],
      [2, 'text d']
    ])
    const locked = store.briefs(cycleId).find((entry) => entry.uid === two.uid)
    expect([locked?.status, locked?.version]).toEqual(['confirmed', 1])
  })

  it('sends a round back for a new version, and ignores a late or repeated result', () => {
    const { cycleId } = discussed([brief('one'), brief('two')])
    expect(store.finishDiscussion(cycleId, { briefs: [brief('late')], reason: '' })).toBe(false)
    const [one] = store.briefs(cycleId)
    store.sendBack(cycleId, '范围太大', 'desktop')
    expect(store.sentBackWith(cycleId)).toBe('范围太大')
    reopen()
    expect(store.openCycles().map((cycle) => cycle.status)).toEqual(['discussing'])
    store.finishDiscussion(cycleId, {
      briefs: [brief('one smaller', { revises: one.number })],
      reason: ''
    })
    expect(store.briefs(cycleId).map((entry) => [entry.content.title, entry.version])).toEqual([
      ['one smaller', 2]
    ])
    expect(() => store.confirm(cycleId, [{ uid: one.uid, version: 1 }], 'desktop')).toThrow()
  })

  it('holds one open round, retries where it failed, and returns items when given up', () => {
    const { id } = store.create(CONFIG)
    const cycle = store.startCycle(id)
    expect(() => store.startCycle(id)).toThrow()
    store.finishCollect(cycle.id, { summary: '', items: items('a', 'b') }, all)
    store.update(id, { config: { ...CONFIG, name: 'renamed' } })
    expect(store.cycle(cycle.id).config.name).toBe('个人网站')
    expect(
      store.fail(cycle.id, {
        stage: 'discuss',
        failure: { code: 'pipelineGroupGone' },
        detail: null
      })
    ).toBe(true)
    expect(store.retry(cycle.id).status).toBe('discussing')
    store.cancel(cycle.id, 'desktop')
    const next = store.startCycle(id)
    expect(store.finishCollect(next.id, { summary: '', items: [] }, all).materialCount).toBe(2)
  })
})
