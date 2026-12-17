// The sample collector: reads feedback from a JSON file on this computer. Written once into the
// capabilities folder, where its owner may edit it; an existing folder or file is never overwritten.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  PIPELINE_CAPABILITY_FILE,
  type PipelineCapabilityManifest
} from '../../shared/pipelines/pipeline-capability'

export const PIPELINE_SAMPLE_ID = 'read-local-feedback'

const MANIFEST: PipelineCapabilityManifest = {
  id: PIPELINE_SAMPLE_ID,
  name: '读取本地反馈',
  description: '从本机的 JSON 文件读取反馈。文件是一个数组，每条至少有 id 和 text。',
  kind: 'script',
  stages: ['collect'],
  effect: 'read',
  command: ['node', 'read-feedback.mjs'],
  credentials: [],
  params: [{ name: 'file', label: '反馈文件', required: true }],
  timeoutSeconds: 30
}

const SCRIPT = `import { readFile, writeFile } from 'node:fs/promises'

const { params } = JSON.parse(await readFile(process.env.LOOM_STEP_INPUT, 'utf8'))
const feedback = JSON.parse(await readFile(params.file, 'utf8'))
const items = feedback.map(({ id, title, text, author, url, createdAt }) => ({
  id: String(id),
  title,
  text,
  author,
  url,
  createdAt
}))

await writeFile(
  process.env.LOOM_STEP_OUTPUT,
  JSON.stringify({ status: 'ok', summary: \`\${items.length} 条反馈\`, items })
)
`

const FEEDBACK = [
  ['手机上点提交没反应', '用 iPhone 打开反馈页，填完点提交没有任何反应，电脑上正常。'],
  ['键盘挡住按钮', '手机弹出键盘以后，提交按钮被挡住了，要先收起键盘才能点。'],
  ['不知道有没有收到', '提交以后没有提示，也看不到我的反馈处理到哪一步了。'],
  ['想传截图', '描述页面问题很费劲，希望能在反馈里附一张截图。'],
  ['首页不知道是做什么的', '第一次打开首页，看了半天没明白这个网站能帮我做什么。']
].map(([title, text], index) => ({ id: `sample-${index + 1}`, title, text }))

export async function writeSampleFile(path: string, text: string): Promise<void> {
  await writeFile(path, text, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') {
      throw error
    }
  })
}

export async function addPipelineSample(
  capabilitiesRoot: string
): Promise<{ capabilityId: string; feedbackFile: string }> {
  const folder = join(capabilitiesRoot, PIPELINE_SAMPLE_ID)
  const feedbackFolder = join(dirname(capabilitiesRoot), 'feedback')
  const feedbackFile = join(feedbackFolder, 'sample-feedback.json')
  await mkdir(folder, { recursive: true })
  await mkdir(feedbackFolder, { recursive: true })
  await writeSampleFile(join(folder, 'read-feedback.mjs'), SCRIPT)
  await writeSampleFile(
    join(folder, PIPELINE_CAPABILITY_FILE),
    `${JSON.stringify(MANIFEST, null, 2)}\n`
  )
  await writeSampleFile(feedbackFile, `${JSON.stringify(FEEDBACK, null, 2)}\n`)
  return { capabilityId: PIPELINE_SAMPLE_ID, feedbackFile }
}
