# Loom 桌面客户端 — 技术说明

> **项目定位**：面向程序员的本地优先（Local-First）多 Agent CLI 编排桌面端。  
> **核心理念**：不重复造 Agent 轮子，直接调度本机已安装的编程 CLI（`claude`、`codex`、`agy` 等），在独立 Git worktree 中把“方案 → 开发 → 测试 → 验收”串成可审查、可打回、可回滚的流水线。

---

## 一、技术栈

| 层 | 选型 |
| :--- | :--- |
| 桌面外壳 | Tauri v2（Rust） |
| 前端 | React 19 + Ant Design 6 + Vite + TypeScript |
| 流程画布 | `@xyflow/react` + `@dagrejs/dagre` 自动布局 |
| 代码与终端 | `monaco-editor`、`@xterm/xterm` + `portable-pty` |
| 存储 | SQLite（`rusqlite` bundled），位于系统应用数据目录 `com.ifor.workbench/tasks.sqlite3` |
| 模板 | YAML（`serde_yaml_ng`），位于根目录 `templates/` |

## 二、核心概念

| 概念 | 说明 | 后端模块 |
| :--- | :--- | :--- |
| 项目 / 工作区 | 项目是一个 Git 仓库；独立工作区使用 `git worktree --detach`；直接对话也可选择在所选项目目录工作 | `workspace/workspaces.rs` |
| Agent | 本机可执行的编程 CLI，按 `catalog.json` 的命令名自动探测 | `agent/agents.rs`、`agent/env.rs`、`agent/providers.rs` |
| 会话 | 每条直接对话固定一个工作目录和独立历史；项目目录模式按项目路径分组保存会话，独立 worktree 模式按工作区 ID 保存。可取消当前轮 | `session/sessions.rs` |
| 运行（run）/ 步骤（task） | 一次流水线执行；步骤间用 `needs` 声明依赖，可要求人工审批 | `run/tasks.rs`、`run/scheduler.rs`、`run/workers.rs` |
| 自由任务 | 由 Agent 按 `free-plan.schema.json` 先提问或拆出步骤，再进入调度 | `run/coordinator.rs` |
| 默认流程 | YAML 定义的固定流程；新任务和工作区按它执行。流程编排里保存后存在应用数据目录 `flows/default.yaml`，未保存或恢复内置时用内置流程 | `flow/templates.rs` |
| 指令库 | Markdown 指令保存在应用数据目录 `flows/instructions.json`。流程步骤按选择顺序引用指令，在新任务入队时生成正文快照。旧流程可沿用原步骤文本。移除指令会将其归档，已引用它的流程仍可运行 | `flow/instructions.rs`、`flow/templates.rs` |
| 订阅流程 | 步骤可多选交付项，每项生成一份独立 Markdown 文件。入队时固定文件名和内容要求；一次回复的所有文件齐备后统一发布事件。旧模板保留单文档交接。下游订阅完成事件（`topic` + `verdict`）后执行；不通过时按 `on_return` 打回上游，限制最多次数 | `flow/subscription.rs`、`flow/rework.rs`、`flow/handoff.rs` |
| 运行队列 | 所有运行都由队列调度；同一工作区的运行排队执行，支持暂停、继续、取消 | `run/run_queue.rs`、`agent/controlled_cli.rs` |
| 流程变更 | 执行中的 Agent 可申请修改后续流程，由用户批准或拒绝 | `run/proposals.rs` |
| 审查 | 按步骤基准（`refs/ifor-workbench/...`）查看文件改动和补丁 | `workspace/review.rs` |
| 运行追踪 | 每次运行的模型调用（发出的提示词、回复、耗时、token、CLI 事件流）和调度决策（派发、成败、打回、放行、流程变更）按时间顺序记入 `trace_spans`，在任务面板的「追踪」抽屉查看；只能看到发给 CLI 和 CLI 输出的内容，CLI 内部拼接的上下文不在其中 | `run/trace.rs` |

内置流程 `templates/subscription.yaml`：方案（Claude，只读）→ 开发（Codex）→ 测试（Antigravity）→ 验收（Claude，只读），开发与测试失败可打回上游。

## 三、目录结构

```text
src/                 前端：main.tsx 入口
  theme/             主题令牌与配色
  shared/            跨模块工具与全局样式（base.css、common.css）
  features/          按业务模块分目录，模块之间可以互相引用
    workspace/       外壳、工作区对话、文件、编辑器、Diff、终端
    session/         会话
    run/             运行、步骤控制、流程变更、任务输入、自由任务
    instruction/     指令列表、Markdown 编辑与预览
    deliverable/     交付内容管理、文件名和正文要求
    template/        模板与流程画布
    agent/           Agent 列表与选择
    settings/        设置
src-tauri/src/       后端：main.rs 注册全部 IPC 命令，settings.rs 工作台设置
  agent/             Agent 探测、调用与进程控制
  workspace/         工作区、文件、审查、终端、图片附件
  session/           会话
  run/               运行、调度、执行、队列、自由任务、流程变更
  flow/              模板与订阅流程（打回、交接）
src-tauri/migrations SQLite 迁移（0001 起顺序编号）
db/scripts/          new_migration.py：生成新迁移文件
templates/           内置流程模板
```

## 四、本地启动

需要 Node.js 22.12+、pnpm 9、Rust 与 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)。在项目根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm tauri dev
```

应用启动时不建库、不迁移；数据库结构变更后需先执行 `pnpm db:migrate`。
