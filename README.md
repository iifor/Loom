# Loom

<img src="resources/build/icon.png" alt="Loom 图标" width="72" />

Loom 是一个在本机运行的桌面开发工作台。你可以在同一个窗口里运行 Codex 或 Claude Code、编辑文件、查看 Git 差异，并用 Git worktree 并行处理多个任务。

## 主要功能

- **工作区**：打开本地文件夹或 Git 仓库，为不同分支创建独立的 Git worktree。
- **智能体和终端**：在聊天或集成终端中使用本机安装的编码工具。Codex、Claude Code 等工具使用各自的登录方式。
- **编辑和审查**：编辑项目文件、查看 Git 差异，并把针对变更行的注释发给智能体。

## 从源码启动

需要 Git、Node.js 24、Python 3 和本机 C++ 编译工具。pnpm 和 Bun 的版本分别见 [package.json](package.json) 和 [config/.bun-version](config/.bun-version)。macOS 可使用 Xcode Command Line Tools，Windows 可使用 Visual Studio Build Tools，Linux 可使用发行版提供的 C++ 工具链和 Electron 运行库。

```bash
git clone https://github.com/iifor/Loom.git
cd Loom
pnpm install
pnpm dev
```

启动后，在 Loom 中打开本地文件夹或 Git 仓库，即可开始工作。

## 许可证

Loom 使用 [MIT 许可证](LICENSE)。
