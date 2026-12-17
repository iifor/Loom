import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PipelineDeployOutput } from '../../shared/pipelines/pipeline-release-output'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { PipelineCollector } from './pipeline-collector'
import { PipelineCredentials } from './pipeline-credentials'
import { PipelineReleaseScripts } from './pipeline-release-scripts'
import { PipelineStore } from './pipeline-store'

const SECRET = 'hunter2-token'
const ECHO = `import { readFileSync, writeFileSync } from 'node:fs'
const input = JSON.parse(readFileSync(process.env.LOOM_STEP_INPUT, 'utf8'))
if (input.params.crash) { console.error('bad token ' + process.env.SITE_TOKEN); process.exit(3) }
writeFileSync(process.env.LOOM_STEP_OUTPUT, JSON.stringify({
  status: 'ok', summary: input.step + ' with ' + process.env.SITE_TOKEN, restore: input.restore
}))`

let folder: string
let store: PipelineStore
let scripts: PipelineReleaseScripts
let credentials: PipelineCredentials
let collector: PipelineCollector

function capability(id: string, manifest: object): void {
  const at = join(folder, 'capabilities', id)
  mkdirSync(at, { recursive: true })
  writeFileSync(join(at, 'run.mjs'), ECHO)
  writeFileSync(
    join(at, 'capability.json'),
    JSON.stringify({
      id,
      name: id,
      kind: 'script',
      stages: ['release'],
      command: ['node', 'run.mjs'],
      ...manifest
    })
  )
}
const trust = async (id: string) => collector.trust(id, (await collector.capability(id)).hash ?? '')
const deploy = (params: Record<string, string> = {}) =>
  scripts.run({ capabilityId: 'deploy', params }, 'deploy', {}, PipelineDeployOutput)

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'loom-release-scripts-'))
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(Buffer.from(text).toReversed()),
    decryptString: (cipher) => Buffer.from(cipher.toReversed()).toString(),
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  })
  store = PipelineStore.open(':memory:')
  credentials = new PipelineCredentials(join(folder, 'credentials.json'))
  collector = new PipelineCollector(store, join(folder, 'capabilities'), credentials)
  scripts = new PipelineReleaseScripts(collector)
  capability('deploy', {
    effect: 'live',
    credentials: ['SITE_TOKEN'],
    rollback: ['node', 'run.mjs', 'back']
  })
})
afterEach(() => {
  store.close()
  _resetSecretStoreForTests()
  rmSync(folder, { recursive: true, force: true })
})

describe('PipelineReleaseScripts', () => {
  it('runs a live script only when trusted and given its credential, which it never reveals', async () => {
    await expect(deploy()).rejects.toThrow(/new or changed/)
    await trust('deploy')
    await expect(deploy()).rejects.toThrow(/SITE_TOKEN/)
    await credentials.set('deploy', 'SITE_TOKEN', SECRET)
    expect(readFileSync(join(folder, 'credentials.json'), 'utf8')).not.toContain(SECRET)
    expect(await credentials.saved('deploy')).toEqual(['SITE_TOKEN'])
    expect((await deploy()).summary).toBe('deploy with ••••')
    const crashed = await deploy({ crash: 'yes' }).catch((error: Error) => error)
    expect(String(crashed)).toContain('bad token ••••')
    expect(JSON.stringify(crashed, Object.getOwnPropertyNames(crashed))).not.toContain(SECRET)
    writeFileSync(join(folder, 'capabilities', 'deploy', 'run.mjs'), `${ECHO}\n`)
    await expect(deploy()).rejects.toThrow(/new or changed/)
  })

  it('lets no script that changes live things, or needs a credential, into a checking step', async () => {
    capability('peek', { effect: 'read', credentials: ['SITE_TOKEN'] })
    const step = (capabilityId: string) => ({ capabilityId, params: {} })
    await expect(scripts.require(step('deploy'), 'check', false)).rejects.toThrow(/can't be used/)
    await expect(scripts.require(step('deploy'), 'verify', false)).rejects.toThrow(/can't be used/)
    await expect(scripts.require(step('peek'), 'check', false)).rejects.toThrow(/can't be used/)
    await expect(scripts.require(step('peek'), 'deploy', false)).rejects.toThrow(/can't be used/)
    expect((await scripts.require(step('deploy'), 'deploy', false)).manifest.id).toBe('deploy')
  })
})
