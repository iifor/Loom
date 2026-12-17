import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PipelineCollector } from './pipeline-collector'
import { PipelineCredentials } from './pipeline-credentials'
import { addPipelineSample, PIPELINE_SAMPLE_ID } from './pipeline-sample'
import { PipelineStore } from './pipeline-store'

let folder: string
let root: string
let store: PipelineStore
let collector: PipelineCollector
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'loom-collector-'))
  root = join(folder, 'capabilities')
  store = PipelineStore.open(':memory:')
  collector = new PipelineCollector(
    store,
    root,
    new PipelineCredentials(join(folder, 'credentials.json'))
  )
})
afterEach(() => {
  store.close()
  rmSync(folder, { recursive: true, force: true })
})

async function trusted(id: string): Promise<void> {
  const { capabilities } = await collector.capabilities()
  const found = capabilities.find((entry) => entry.manifest?.id === id)
  await collector.trust(id, found?.hash ?? '')
}

describe('PipelineCollector', () => {
  it('runs the sample only once trusted, and not after any of its files changed', async () => {
    const { feedbackFile } = await addPipelineSample(root)
    const collect = { capabilityId: PIPELINE_SAMPLE_ID, params: { file: feedbackFile } }
    const untrusted = { data: { botFailure: { code: 'pipelineCapabilityUntrusted' } } }
    await expect(collector.collect(collect, null)).rejects.toMatchObject(untrusted)
    await trusted(PIPELINE_SAMPLE_ID)
    const { items } = await collector.collect(collect, null)
    expect(items.map((item) => item.id)).toEqual([
      'sample-1',
      'sample-2',
      'sample-3',
      'sample-4',
      'sample-5'
    ])
    writeFileSync(join(root, PIPELINE_SAMPLE_ID, 'helper.mjs'), 'export {}')
    await expect(collector.collect(collect, null)).rejects.toMatchObject(untrusted)
  })

  it('refuses to collect with a script that changes things, and stops one that runs too long', async () => {
    const add = (id: string, changes: Record<string, unknown>, script: string): void => {
      mkdirSync(join(root, id), { recursive: true })
      writeFileSync(join(root, id, 'run.mjs'), script)
      const manifest = {
        id,
        name: id,
        kind: 'script',
        stages: ['collect'],
        effect: 'read',
        command: ['node', 'run.mjs'],
        ...changes
      }
      writeFileSync(join(root, id, 'capability.json'), JSON.stringify(manifest))
    }
    add('deploys', { effect: 'live' }, '')
    await expect(
      collector.collect({ capabilityId: 'deploys', params: {} }, null)
    ).rejects.toMatchObject({ data: { botFailure: { code: 'pipelineCapabilityUnsupported' } } })
    add('hangs', { timeoutSeconds: 1 }, 'setTimeout(() => {}, 60_000)')
    await trusted('hangs')
    await expect(collector.collect({ capabilityId: 'hangs', params: {} }, null)).rejects.toThrow(
      'stopped after 1s'
    )
  })
})
