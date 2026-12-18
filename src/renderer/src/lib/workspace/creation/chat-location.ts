export type ChatLocation = 'main' | 'worktree'

const change =
  /\b(?:fix|implement|add|remove|delete|change|update|rewrite|modify|refactor|edit|create|build|write|patch|rename|replace|upgrade|optimize|revert|apply|move|make|enable|disable|resolve|clean\s+up|format|lint|trim|bump)\b|修复|修正|修好|修改|改成|改为|添加|新增|增加|实现|重构|删除|移除|更新|优化|创建|编写|替换|升级|调整|补上|重写|解决|处理一下|换成|做个|加一|改一下|清理|格式化|精简|把./iu
const englishRead =
  /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:explain|read|review|describe|summarize|analyse|analyze|inspect|find|locate|list|show|trace|tell me|walk me through)\b/iu
const existingFeature = /^(?:does|is|are)\s+(?:this|that|these|those|the|it)\b.+\?$/iu
const englishQuestion =
  /^(?:how|why|what|where|which|who|when)\s+(?:do|does|did|can|should|would|will|is|was|were|are|has|have|to)\b|^(?:what|who|which)\s+(?:happens|handles|calls|owns|uses|runs|file|module|function|class)\b|^(?:what|where|who|how)['’]s\b/iu
const chineseRead =
  /^(?:(?:能不能|可以|能否|可否|能|麻烦|请|帮我|给我|先)\s*){0,4}(?:查一下|读一下|读下|查看|梳理|列出|告诉我|(?:说明(?!文档)|解释|介绍|分析|阅读|总结|讲解|查找)(?!页|界面|按钮|模块|组件|面板|工具|功能|菜单|窗口|弹窗|报告|结果))/u
const chineseQuestion =
  /^(?:为什么|为何|如何|什么是|哪些|哪里|谁)|(?:为什么|为何)(?:会|不|没|报错|失败|崩溃)|(?:怎么|如何)(?:工作|运行|运作|使用|调用|实现的|处理|判断|区分|计算)|是(?:什么|怎样|怎么样|如何)|在哪里|在哪儿|有哪些|什么意思|实现原理|实现逻辑|^(?:这个|该|此|本|当前|现在|项目|系统|功能|模块|应用).*支持.+吗[?？]?$|是否(?:有|支持|使用|存在|启用)/u
const request =
  /能不能|能否|可否|可以|帮我|麻烦|请你|请帮|希望|需要|\b(?:can|could|would|will) you\b/iu

function isReadOnly(text: string): boolean {
  // Advice about a change is read-only. A separate instruction still takes precedence.
  const instructions = text.replace(
    /(?:怎么|如何)实现的|实现原理|实现逻辑|\bhow (?:do i|can i|to) (?:fix|add|remove|update|change|implement)\b/giu,
    ''
  )
  if (change.test(instructions) || /[?？。!！;；\n]\s*\S|\.\s+\S/iu.test(text)) {
    return false
  }
  if (englishRead.test(text) || chineseRead.test(text)) {
    return true
  }
  if (request.test(text)) {
    return false
  }
  return existingFeature.test(text) || englishQuestion.test(text) || chineseQuestion.test(text)
}

export function inferChatLocation(message: string): ChatLocation {
  const text = message
    .trim()
    .replace(/^(?:请问|在这个项目里|hi\b|hello\b)[，,\s]*/iu, '')
    .replace(/,\s*please[.!]?$/iu, '')
  const clauses = text.split(
    /(?:[,，]\s*)?(?:\band(?:\s+then)?\b|\bthen\b|[&+]|并且?|然后|再|顺便)\s*|[,，]/iu
  )
  return clauses.every((clause) => isReadOnly(clause.trim())) ? 'main' : 'worktree'
}
