import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { WORKTREE_LISTING_SCOPE_NOTES } from './worktree-listing-scope-notes'
import { WORKTREE_CREATE_COMMAND_SPEC } from './worktree-create'
import { WORKTREE_SET_COMMAND_SPEC } from './worktree-set'
import { REPO_COMMAND_SPECS } from './repo'
import { TERMINAL_SEND_COMMAND_SPEC } from './terminal-send'
import { TERMINAL_CLOSE_COMMAND_SPEC } from './terminal-close'
import { TERMINAL_SET_PANE_TITLE_COMMAND_SPEC } from './terminal-set-pane-title'

export const CORE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['open'],
    summary: 'Launch Loom and wait for the runtime to be reachable',
    usage: 'loom open [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Starts Loom without taking the foreground and does nothing when a Loom window is already open. Agents should run it only when the user asks or `loom status --json` reports Loom is not running or still cannot connect after about 30 seconds of retries, never to retry a failed command.'
    ],
    examples: ['loom open', 'loom open --json']
  },
  {
    path: ['serve'],
    summary: 'Start the Loom runtime without a desktop window',
    usage: 'loom serve [--bind <ip>] [--port <port>] [--recipe-json --project-root <dir>]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'bind',
      'port',
      'pairing-address',
      'no-pairing',
      'grant-desktop-control',
      'allow-public',
      'refuse-public',
      'recipe-json',
      'project-root',
      'supervise',
      'force'
    ],
    notes: [
      'Use --bind 127.0.0.1 to listen locally. Port 0 selects a free port.',
      'Use --recipe-json with --project-root to start a detached server and print a private pairing code.'
    ],
    examples: ['loom serve --bind 127.0.0.1 --port 0']
  },
  {
    path: ['status'],
    summary: 'Show app/runtime/graph readiness',
    usage: 'loom status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      "caller.loomSessionId is this agent's Loom session ID, as Loom resolved it, when the agent runs as a Loom session; otherwise caller is omitted."
    ],
    examples: ['loom status', 'loom status --json']
  },
  {
    path: ['claude-teams'],
    argumentMode: 'passthrough',
    summary: 'Start Claude Code Agent Teams in the current Loom terminal',
    usage: 'loom claude-teams [claude args...]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Passes all following arguments through to Claude Code after enabling Agent Teams native panes.',
      'Must be run from inside a Loom terminal. Starts Claude Code Agent Teams in the current pane and opens teammates as native Loom splits.'
    ],
    examples: ['loom claude-teams', 'loom claude-teams --resume <session-id>']
  },
  ...REPO_COMMAND_SPECS,
  {
    path: ['worktree', 'list'],
    summary: 'List Loom-managed worktrees',
    usage: 'loom worktree list [--repo <selector>] [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'repo', 'limit'],
    notes: [...WORKTREE_LISTING_SCOPE_NOTES]
  },
  {
    path: ['worktree', 'show'],
    summary: 'Show one worktree',
    usage: 'loom worktree show --worktree <selector> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree']
  },
  {
    path: ['worktree', 'activate'],
    summary: 'Open a worktree',
    usage: 'loom worktree activate --worktree <selector> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree'],
    notes: [
      'Folder workspaces cannot be activated from the CLI yet; open them from the Loom sidebar.'
    ],
    examples: ['loom worktree activate --worktree branch:fix-login']
  },
  {
    path: ['worktree', 'current'],
    summary: 'Show the Loom-managed worktree for the current directory',
    usage: 'loom worktree current [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Resolves the current shell directory to a path: selector so agents can target the enclosing Loom worktree without spelling out $PWD.'
    ],
    examples: ['loom worktree current', 'loom worktree current --json']
  },
  WORKTREE_CREATE_COMMAND_SPEC,
  WORKTREE_SET_COMMAND_SPEC,
  {
    path: ['worktree', 'rm'],
    aliases: [
      ['worktree', 'remove'],
      ['worktree', 'delete']
    ],
    destructive: true,
    summary: 'Remove a Git worktree or a folder workspace entry from Loom',
    usage:
      'loom worktree rm --worktree <selector> [--force] [--delete-branch] [--run-hooks] [--allow-failed-archive-hook] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'worktree',
      'force',
      'delete-branch',
      'run-hooks',
      'allow-failed-archive-hook'
    ],
    notes: [
      'Needs an explicit workspace: --worktree current and active are refused, and the error names the selector they resolve to right now, as `git worktree remove` needs a path. For a non-root folder workspace, removes its Loom entry and stops its sessions without deleting the folder or touching Git. The folder project root cannot be removed with this command. For a group folder workspace (folder:<id>, or a path:/name: selector that matches one), Loom forgets it and the folder stays on disk; --delete-branch is refused; --run-hooks runs its group Archive script on supported hosts.',
      'Use --worktree "id:<full-instance-id>" with the full id from loom worktree list --json to select one folder workspace; several entries can share the same path.',
      'Repo-defined loom.yaml archive hooks are skipped unless --run-hooks is passed.',
      'With --run-hooks, a failed archive hook blocks the removal: nothing is stopped, deleted or deregistered, and the command exits non-zero with error code worktree_archive_hook_failed. --force does not waive this.',
      'Pass --allow-failed-archive-hook to delete anyway after the hook has run and failed; the waived failure is reported back on result.archiveHookOverride. It requires --run-hooks and is rejected without it, because with no hook running there is no failure to waive.',
      'On newer hosts with branch-choice support, Git worktree removal keeps the local branch, including with --force. Pass --delete-branch to attempt safe branch deletion, including branches that predated the worktree. Loom proves a branch is merged into its base ref (recorded base, origin/HEAD, or HEAD) before deleting it; branches that are only pushed to their own upstream or whose changes cannot be proved merged are retained. In --json output, newer hosts report result.branchDeleted and result.branchDeleteOutcome (deleted, skipped, preserved, checked-out, not-found, or detached). Older hosts keep their existing branch policy, print a warning, and omit branchDeleted; a removal result without branchDeleted does not confirm branch deletion.'
    ]
  },
  {
    path: ['worktree', 'ps'],
    summary: 'Show a compact orchestration summary across worktrees',
    usage: 'loom worktree ps [--since <age>] [--limit <n>] [--agent-wait] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'since', 'limit', 'agent-wait'],
    notes: [
      ...WORKTREE_LISTING_SCOPE_NOTES,
      'Each workspace shows its project, the bot it is under (if any), its PR and issue, and each open agent with what it was last asked and last said. An idle agent is open at its prompt; `--terminal` messages it. "open, no handle yet" is a live agent with no handle; `loom terminal list --worktree <id>` gives its terminal one. --since 7d (or 30m, 12h, 2w) lists only workspaces active in that time, most recent first.',
      'JSON omits agentWait by default; pass --agent-wait to add the `terminal show` wait verdict to each terminal-backed agent row on the returned page.'
    ]
  },
  {
    path: ['terminal', 'list'],
    summary: 'List live Loom-managed terminals',
    usage:
      'loom terminal list [--worktree <selector>] [--limit <n>] [--include-visual-layouts] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'limit', 'include-visual-layouts'],
    notes: [
      'JSON omits visualLayouts by default; pass --include-visual-layouts when machine-readable tab and pane topology is required.'
    ]
  },
  {
    path: ['terminal', 'show'],
    summary: 'Show terminal metadata and preview',
    usage: 'loom terminal show [--terminal <handle>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'terminal']
  },
  {
    path: ['terminal', 'read'],
    summary: 'Read bounded terminal output',
    usage:
      'loom terminal read [--terminal <handle>] [--cursor <n>] [--limit <n>] [--screen] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'terminal', 'cursor', 'limit', 'screen'],
    notes: [
      'Omit --terminal to target the active terminal in the current worktree.',
      'By default this returns accumulated terminal output with escape sequences stripped, not the rendered screen. Any program that repaints a line — shells, progress bars, TUIs — comes back as stacked fragments, so one `clear` keystroke by keystroke reads as `cclclecleaclear`, and spaces a prompt draws by moving the cursor are absent.',
      'Use --screen to read what the terminal actually renders. Prefer it whenever the answer depends on how output looks rather than what was emitted over time; the default is unsuitable for verifying rendered output.',
      'The result reports source: stream when it is accumulated output, screen when it is the rendered screen, and screen-unavailable when a screen was asked for but none could be rendered and the accumulated output is being returned instead. An absent source means the host predates the field.',
      'When present, draft is UI-only composer text excluded from tail; never treat it as terminal output or a submitted instruction.',
      '--screen and --cursor are mutually exclusive: a screen read is the current frame and has no history to page.',
      'With --json, fields are under result.terminal: handle, status (running | exited | unknown), tail (output lines), tailRows (row-wrap metadata aligned with tail), truncated, limited, oldestCursor, nextCursor, latestCursor, returnedLineCount (lines in tail), source, draft. Fields other than handle, status, tail, truncated, and nextCursor may be absent.',
      'truncated means requested or older output is no longer retained; limited means the line limit (--limit, default 120 for tail previews) or the size budget cut this response short.',
      'Use --cursor with the nextCursor value from a previous read to get only new output since that read. nextCursor is null when the terminal has no line cursors to page.',
      'latestCursor is the end of retained output, not a paging token: after a cursor read, keep paging with nextCursor while limited is true and nextCursor differs from latestCursor.',
      'Use --limit to request more retained lines for long agent responses; when a tail preview is limited and line cursors are available, page retained output from its start with --cursor <oldestCursor> --limit <n>.',
      'Useful for capturing the response to a command: read before sending, then read --cursor <prev> after waiting.'
    ],
    examples: [
      'loom terminal read --json',
      'loom terminal read --terminal term_abc123 --cursor 42 --limit 1000 --json',
      'loom terminal read --terminal term_abc123 --screen --json'
    ]
  },
  TERMINAL_SEND_COMMAND_SPEC,
  {
    path: ['terminal', 'wait'],
    summary: 'Wait for a terminal condition',
    usage:
      'loom terminal wait [--terminal <handle>] --for exit|tui-idle [--timeout-ms <ms>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'terminal', 'for', 'timeout-ms']
  },
  {
    path: ['terminal', 'stop'],
    hidden: true,
    summary: 'Deprecated compatibility command for stopping terminal processes',
    usage: 'loom terminal stop --worktree <selector> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree'],
    notes: [
      'Deprecated: use terminal close --worktree <selector> --all to stop the processes and durably remove their terminal surfaces.'
    ]
  },
  {
    path: ['terminal', 'create'],
    summary: 'Create a terminal session in the current worktree',
    usage:
      'loom terminal create [--worktree <selector>] [--title <name>] [--command <text>] [--shell <shell>] [--focus] [--keep-open] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'command', 'shell', 'title', 'focus', 'keep-open'],
    notes: [
      'Creates a visible terminal tab without switching focus when possible; falls back to a background handle if the UI cannot adopt it. Pass --focus to switch to it.',
      'This creates a terminal and runs --command in it. To start an agent, use `loom agent launch` (or `loom worktree create --agent` for a new checkout), which follows your Chat | CLI choice.',
      'Run from an orchestration worker, the terminal closes when that worker closes; pass --keep-open to keep it.',
      '--shell picks the shell the terminal IS on a Windows host (cmd.exe, powershell.exe, pwsh.exe, wsl.exe, bash.exe, git-bash); --command is typed into whatever shell the host started, so `--command cmd.exe` leaves a cmd running INSIDE the default shell and exiting it drops back to that shell.',
      'A host that cannot apply --shell refuses the create rather than quietly spawning its default shell: macOS and Linux execution hosts spawn the login shell, terminals routed over SSH resolve their shell on the SSH host, a --shell that contradicts the project execution runtime (WSL vs Windows host) is refused, and a Loom host older than --shell is refused by the CLI.'
    ],
    examples: [
      'loom terminal create --json',
      'loom terminal create --worktree active --command "pnpm dev" --json',
      'loom terminal create --worktree path:/projects/myapp --title "RUNNER" --command "npm test"',
      'loom terminal create --worktree path:/projects/myapp --command "pnpm dev" --focus',
      'loom terminal create --worktree path:C:/src/app --shell cmd.exe --json'
    ]
  },
  {
    path: ['terminal', 'switch'],
    // Preserve the legacy focus verb.
    aliases: [['terminal', 'focus']],
    summary: 'Ask Loom to show a terminal tab',
    usage: 'loom terminal switch [--terminal <handle>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'terminal'],
    notes: [
      'It asks a Loom window to show the terminal; agents should run it only when the user asked to switch.',
      "With --environment, Loom asks that server's window first, then this machine's desktop app if the server succeeds without confirming."
    ],
    examples: ['loom terminal switch --terminal term_abc123']
  },
  TERMINAL_CLOSE_COMMAND_SPEC,
  {
    path: ['terminal', 'rename'],
    summary: 'Set or clear the title of a terminal tab',
    usage: 'loom terminal rename [--terminal <handle>] [--title <text>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'terminal', 'title'],
    notes: ['Omit --title or pass an empty string to reset to the auto-generated title.'],
    examples: [
      'loom terminal rename --terminal term_abc123 --title "RUNNER"',
      'loom terminal rename --terminal term_abc123 --json'
    ]
  },
  TERMINAL_SET_PANE_TITLE_COMMAND_SPEC,
  {
    path: ['terminal', 'split'],
    summary: 'Split an existing terminal pane',
    usage:
      'loom terminal split [--terminal <handle>] [--direction horizontal|vertical] [--command <text>] [--retry-split <leafId>] [--keep-open] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'terminal', 'direction', 'command', 'retry-split', 'keep-open'],
    notes: [
      'Run from an orchestration worker, the new pane closes when that worker closes; pass --keep-open to keep it.',
      'A timeout does not mean the split failed: the pane may still open and run --command. Re-run the same command with --retry-split <leafId> from the error to wait for that pane instead of splitting again.'
    ],
    examples: [
      'loom terminal split --terminal term_abc123 --direction horizontal --json',
      'loom terminal split --terminal term_abc123 --command "codex"'
    ]
  }
]
