// The sample release script: publishes a result to a folder on this computer and can put the folder
// back. Written once into the capabilities folder, where its owner may turn it into a real deploy.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PIPELINE_CAPABILITY_FILE,
  type PipelineCapabilityManifest
} from '../../shared/pipelines/pipeline-capability'
import { writeSampleFile } from './pipeline-sample'

const RELEASE_SAMPLE_ID = 'publish-to-folder'

const MANIFEST: PipelineCapabilityManifest = {
  id: RELEASE_SAMPLE_ID,
  name: '发布到本地文件夹',
  description: '把成果放进本机的一个文件夹。原来的文件夹改名保留，回退时换回来。',
  kind: 'script',
  stages: ['release'],
  effect: 'live',
  command: ['node', 'publish.mjs'],
  rollback: ['node', 'rollback.mjs'],
  credentials: [],
  params: [
    { name: 'target', label: '发布到哪个文件夹（完整路径）', required: true },
    { name: 'url', label: '发布后的网址（可不填）', required: false }
  ],
  timeoutSeconds: 300
}

const PUBLISH = `// 输入：code（提交和分支，没有代码时为 null）、workspace（工作区路径）、files（成果文件）、
// live（现在线上的提交，不知道时为 null）、
// params（上面填的参数）、allowed（用户确认过的风险）。
// 输出：status 写 ok 表示已上线；写 failed 表示“线上没有任何变化”，做不到这一点就直接抛错。
// restore 会原样交给 rollback.mjs。
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'

const { params, code, workspace, files, release } = JSON.parse(
  await readFile(process.env.LOOM_STEP_INPUT, 'utf8')
)
const say = (result) => writeFile(process.env.LOOM_STEP_OUTPUT, JSON.stringify(result))
const { target } = params

if (!isAbsolute(target)) {
  await say({ status: 'failed', summary: '发布的文件夹要写完整路径。' })
} else {
  const next = \`\${target}.next-\${release.slice(0, 8)}\`
  const kept = \`\${target}.before-\${release.slice(0, 8)}\`
  const published = code
    ? execFileSync('git', ['ls-files', '-z'], { cwd: workspace, encoding: 'utf8' })
        .split('\\0')
        .filter(Boolean)
        .map((name) => ({ from: join(workspace, name), name }))
    : files.map(({ path, name }) => ({ from: path, name }))
  for (const { from, name } of published) {
    await mkdir(dirname(join(next, name)), { recursive: true })
    await cp(from, join(next, name))
  }
  const existed = await stat(target).then(() => true, () => false)
  if (existed) {
    await rename(target, kept)
  }
  await rename(next, target)
  await say({
    status: 'ok',
    summary: \`\${published.length} 个文件已发布到 \${target}\`,
    ...(params.url ? { url: params.url } : {}),
    restore: { kept: existed ? kept : null }
  })
}
`

const ROLLBACK = `// 输入里的 restore 是 publish.mjs 当时写下的内容。
import { readFile, rename, writeFile } from 'node:fs/promises'

const { params, restore, release } = JSON.parse(await readFile(process.env.LOOM_STEP_INPUT, 'utf8'))
if (!restore) {
  throw new Error('没有记下发布前的版本，无法自动恢复。')
}
await rename(params.target, \`\${params.target}.undone-\${release.slice(0, 8)}\`)
if (restore.kept) {
  await rename(restore.kept, params.target)
}
await writeFile(
  process.env.LOOM_STEP_OUTPUT,
  JSON.stringify({ status: 'ok', summary: '已换回发布前的文件夹。' })
)
`

export async function addPipelineReleaseSample(
  capabilitiesRoot: string
): Promise<{ capabilityId: string }> {
  const folder = join(capabilitiesRoot, RELEASE_SAMPLE_ID)
  await mkdir(folder, { recursive: true })
  await writeSampleFile(join(folder, 'publish.mjs'), PUBLISH)
  await writeSampleFile(join(folder, 'rollback.mjs'), ROLLBACK)
  await writeSampleFile(
    join(folder, PIPELINE_CAPABILITY_FILE),
    `${JSON.stringify(MANIFEST, null, 2)}\n`
  )
  return { capabilityId: RELEASE_SAMPLE_ID }
}
