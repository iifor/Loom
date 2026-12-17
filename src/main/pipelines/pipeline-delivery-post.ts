// What the agent in charge of a confirmed requirement is told. Unlike a collaboration started in a
// chat, nobody is there to answer: it neither asks nor waits for a go-ahead, and it can't change the
// requirement, only report that it must change.
import { PIPELINE_DELIVERY_FENCE } from '../../shared/pipelines/pipeline-delivery-report'
import type { PipelineConfig } from '../../shared/pipelines/pipeline-records'
import type { PipelineCapability } from '../../shared/pipelines/pipeline-capability'
import { pipelineSpeaksChinese } from './pipeline-discussion-post'

type Scenario = Pick<PipelineConfig, 'name' | 'goal'>

const example = (version: number): string =>
  JSON.stringify(
    {
      version,
      status: 'ok',
      summary: '…',
      acceptance: [{ criterion: 1, outcome: 'passed', note: '…', evidence: ['evidence/1.png'] }],
      files: [],
      sendBacks: 0,
      risks: []
    },
    null,
    2
  )

type Place = { workspace: string; folder: string; git: boolean }

type Copy = {
  start: (version: number) => string
  rules: (place: Place) => string
  tools: string
  script: string
  skill: string
  params: string
  report: (version: number) => string
  requirement: string
  comment: string
  earlier: string
  nudge: string
  check: string
  fix: string
}

const ENGLISH: Copy = {
  start: (version) =>
    `You are in charge of carrying out one requirement with other agents. Its owner confirmed and locked it as version ${version}, and is not here: do not ask them anything, and do not wait for a go-ahead.`,
  rules: ({ workspace, folder, git }) =>
    `Rules:
1. Do exactly what the requirement says. You may not change, extend or reinterpret it. If it can't be done as written, or an answer is a product decision it does not cover, stop and report "needs_change" with the reason.
2. Use the Loom orchestration skill: create one run with this requirement as its objective, split it into tasks that follow the workflow below in order, put each stage's instructions and done criteria into its tasks, and start them with that stage's agent in this same workspace. Do the stages marked for you yourself. Start right away, without posting a plan first.
3. When a stage finds that earlier work fails, send it back with \`orchestration task-send-back\`, with its limit as --max-rounds. Past the limit, stop and report "failed".
4. Questions from other agents come to you. Answer them from the requirement and the code.
5. Work only in ${workspace} and ${folder}. Do not push, merge, deploy, publish, message anyone, or touch data outside them.
6. ${git ? 'Commit everything on the current branch before you report; git status must be clean.' : 'Put the finished files in the workspace and list them in "files".'}
7. Every acceptance criterion needs evidence someone can open: save a screenshot or the output of the check in ${folder}/evidence. Take it from the check itself, never from what another agent claims.
8. While other agents are working, end your turn; their results wake you.`,
  tools: 'Scripts and skills you may use where they fit the deliverable:',
  script:
    'a script. Run it from its folder with LOOM_STEP_INPUT set to a JSON file {"version":1,"stage":"deliver","params":{…}} and LOOM_STEP_OUTPUT set to where it writes its JSON result. Command:',
  skill: 'a skill. Read SKILL.md in its folder and follow it.',
  params: 'Params:',
  report: (version) =>
    `When everything is finished and checked, and only then, end with exactly one block in this format:

\`\`\`${PIPELINE_DELIVERY_FENCE}
${example(version)}
\`\`\`

- status: ok when the work itself is done; failed when you could not get it done (say why in summary); needs_change (say in summary what must change and why).
- acceptance: one entry per criterion, by its number. outcome: passed, failed (say why in note), or unchecked when it can't be checked on this computer, such as on a real phone (say in note what you did check and how the owner can check the rest). An unchecked criterion is no reason to report "failed".
- files: {"path","title"} of each finished file that is not code. sendBacks: how often a check sent work back.
- summary, note and risks are for the owner, in the language of the requirement.`,
  requirement: 'The requirement:',
  comment:
    'The owner looked at the result and sent it back with this comment. The requirement stays the same; fix the result, check it again and report again:',
  earlier:
    'Earlier work on this is already in the workspace. Look at it first and carry on from it instead of starting over.',
  nudge: `Nobody is working on this and there is no report yet. Carry on from where it stopped until it is done, then end with the \`${PIPELINE_DELIVERY_FENCE}\` block.`,
  check: `An agent you started has been working for a while without reporting back. Check on it through the orchestration skill. If it is still making progress, leave it alone and end your turn. If it is stuck, for example on a command that never ends, get it going again or stop it and have the task done another way.`,
  fix: `Loom could not accept the report. Fix what is wrong, then end with one corrected \`${PIPELINE_DELIVERY_FENCE}\` block. Problems:`
}

const CHINESE: Copy = {
  start: (version) =>
    `请你负责牵头，和其他 Agent 一起落地一项需求。需求已经由负责人确认，锁定在第 ${version} 版。负责人现在不在场：不要向他提问，也不要等他同意才开始。`,
  rules: ({ workspace, folder, git }) =>
    `规则：
1. 严格按需求做，不能修改、扩大或另行解释需求。照原样做不了，或者遇到需求没写明的产品决定，就停下来，用 needs_change 报告原因。
2. 使用 Loom 的 orchestration 技能：建一个 Run，目标就是这项需求；按下面的流程顺序拆成任务，把每个阶段的说明和完成标准写进任务，交给该阶段的 Agent，在当前这个工作区里做。标明由你做的阶段，你自己做。直接开始，不用先发计划。
3. 某个阶段发现前面的工作有问题，用 \`orchestration task-send-back\` 退回，--max-rounds 填流程里的上限。超过上限就停下来，报告 failed。
4. 其他 Agent 的问题由你根据需求和代码回答。
5. 只在 ${workspace} 和 ${folder} 里工作。不要推送、合并、部署、发布，不要给任何人发消息，也不要动这两个位置以外的数据。
6. ${git ? '报告之前，把全部改动提交到当前分支，git status 必须是干净的。' : '做好的文件放在工作区里，并写进 files。'}
7. 每条验收标准都要有打得开的证据：把截图或检查的输出存到 ${folder}/evidence。证据必须来自实际检查，不能只凭其他 Agent 的说法。
8. 其他 Agent 在工作时，结束你这一轮就行，有结果会叫醒你。`,
  tools: '下面的脚本和技能，适合这项成果时可以用：',
  script:
    '脚本。在它的文件夹里运行，LOOM_STEP_INPUT 指向一个 JSON 文件 {"version":1,"stage":"deliver","params":{…}}，LOOM_STEP_OUTPUT 指向它写 JSON 结果的位置。命令：',
  skill: '技能。先读它文件夹里的 SKILL.md，再照着做。',
  params: '参数：',
  report: (version) =>
    `全部做完并检查过以后（没做完就不要写），最后写且只写一个下面格式的代码块：

\`\`\`${PIPELINE_DELIVERY_FENCE}
${example(version)}
\`\`\`

- status：工作本身做完了就写 ok；做不出来写 failed（在 summary 里说明原因）；needs_change（在 summary 里说明需求哪里要变、为什么）。
- acceptance：每条验收标准写一项，criterion 是它的序号。outcome：passed 通过；failed 没通过（在 note 里说明原因）；unchecked 在这台电脑上检查不了，比如要用真机（在 note 里写明已经检查了什么、负责人该怎么看剩下的）。有 unchecked 的标准，不算 failed。
- files：代码以外的成品文件，每个写 {"path","title"}。sendBacks：检查退回过几次。
- summary、note、risks 是给负责人看的，用需求的语言写。`,
  requirement: '需求：',
  comment: '负责人看过成果，退回并附上意见。需求没有变，请修改成果，重新检查，再报告一次：',
  earlier: '工作区里已经有之前做的部分，先看一遍，接着做，不要从头来。',
  nudge: `现在没有人在做这项工作，也还没有报告。请从停下的地方继续做完，最后写上 \`${PIPELINE_DELIVERY_FENCE}\` 代码块。`,
  check: `你启动的 Agent 已经工作了一段时间，还没有汇报。请用 orchestration 技能看看它的情况：还在推进就不要打扰，直接结束这一轮；如果卡住了（比如某个命令一直不结束），就让它继续，或者停掉它、换个方式完成这个任务。`,
  fix: `Loom 没能接受这份报告。请先解决问题，再写一个修正后的 \`${PIPELINE_DELIVERY_FENCE}\` 代码块。问题如下：`
}

const copyFor = (scenario: Scenario): Copy => (pipelineSpeaksChinese(scenario) ? CHINESE : ENGLISH)

export function pipelineDeliveryPost(input: {
  scenario: Scenario
  version: number
  requirement: string
  /** The collaboration flow's stages, as text. */
  workflow: string
  place: Place
  tools: readonly PipelineCapability[]
  comment: string | null
  /** An agent starts over in a workspace that already holds work. */
  earlierWork: boolean
}): string {
  const { version, requirement, workflow, place, tools, comment, earlierWork } = input
  const copy = copyFor(input.scenario)
  const listed = tools.flatMap(({ manifest, folder }) => {
    if (!manifest) {
      return []
    }
    const how =
      manifest.kind === 'script'
        ? `${copy.script} ${JSON.stringify(manifest.command ?? [])}`
        : copy.skill
    const params = manifest.params.map(({ name, label }) => (label ? `${name} (${label})` : name))
    return [
      `- ${manifest.name} (${folder}): ${[manifest.description, how, params.length > 0 && `${copy.params} ${params.join(', ')}`].filter(Boolean).join(' ')}`
    ]
  })
  return [
    copy.start(version),
    copy.rules(place),
    workflow,
    listed.length > 0 && `${copy.tools}\n${listed.join('\n')}`,
    copy.report(version),
    `${copy.requirement}\n\n${requirement}`,
    earlierWork && copy.earlier,
    comment && `${copy.comment}\n${comment}`
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** To the agent that did the work and still knows it. */
export function pipelineDeliverySendBackPost(
  scenario: Scenario,
  version: number,
  comment: string
): string {
  const copy = copyFor(scenario)
  return `${copy.comment}\n${comment}\n\n${copy.report(version)}`
}

export const pipelineDeliveryNudgePost = (scenario: Scenario): string => copyFor(scenario).nudge

export const pipelineDeliveryCheckPost = (scenario: Scenario): string => copyFor(scenario).check

export const pipelineDeliveryFixPost = (scenario: Scenario, errors: readonly string[]): string =>
  `${copyFor(scenario).fix}\n${errors.map((error) => `- ${error}`).join('\n')}`
