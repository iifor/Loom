import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { TRIGGER_REPEATS_NOTE } from './automation-trigger-hints'

const AUTOMATION_TARGET_FLAGS = [
  'repo',
  'workspace',
  'project',
  'host',
  'project-host-setup',
  'source-context',
  'workspace-mode',
  'base-branch',
  'setup'
]
const AUTOMATION_SCHEDULE_FLAGS = ['trigger', 'schedule', 'time', 'day', 'timezone']
const AUTOMATION_PRECHECK_FLAGS = ['precheck', 'precheck-timeout']
const AUTOMATION_STATE_SWITCHES = ['enabled', 'disabled', 'reuse-session', 'fresh-session']
const AUTOMATION_STATE_FLAGS = [...AUTOMATION_STATE_SWITCHES, 'missed-run-grace-minutes']

export const AUTOMATION_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['automations', 'list'],
    summary: 'List scheduled Loom automations',
    usage: 'loom automations list [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['loom automations list', 'loom automations list --json']
  },
  {
    path: ['automations', 'show'],
    summary: 'Show one Loom automation',
    usage: 'loom automations show <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    positionalArgs: ['id'],
    examples: ['loom automations show 2f9e...', 'loom automations show --id 2f9e... --json']
  },
  {
    path: ['automations', 'create'],
    summary: 'Create a scheduled Loom automation',
    usage:
      'loom automations create --name <name> (--trigger <preset|cron|rrule> | --on "<source>.<event> ..."... | --once --by <time> with --bot) --prompt <text> (--provider <agent> [--setup run|skip] [--repo <selector>|--workspace <selector>|--project <id-or-name> [--host <host>]|--project-host-setup <id>] | --bot <name> [--agent <agent> [--model <id>] [--effort <level>]] [--runs-in new|chat|chat:<id>] [--results-to chat|thread|none|channel:<channel>] [--once [--by <time>]] [--item <n>]) [--precheck <command>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'item',
      'name',
      'prompt',
      'provider',
      'extra-agent-args',
      'bot',
      'agent',
      'model',
      'effort',
      'runs-in',
      'results-to',
      'on',
      'once',
      'by',
      ...AUTOMATION_PRECHECK_FLAGS,
      ...AUTOMATION_TARGET_FLAGS,
      ...AUTOMATION_SCHEDULE_FLAGS,
      ...AUTOMATION_STATE_FLAGS
    ],
    notes: [
      '--trigger accepts a preset: hourly, daily, weekdays or weekly (--time HH:MM, default 09:00; --day 0-6 for weekly, default 1 = Monday), e.g. --trigger daily --time 08:30. Or a 5-field cron expression, e.g. --trigger "*/10 * * * *" (every 10 minutes) or "0 9 * * 1-5" (weekdays at 9:00). Or an RRULE: FREQ=HOURLY with BYMINUTE (FREQ=HOURLY;BYMINUTE=15), FREQ=DAILY with BYHOUR and BYMINUTE (FREQ=DAILY;BYHOUR=9;BYMINUTE=0), or FREQ=WEEKLY with BYDAY, BYHOUR and BYMINUTE (FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=0), with no RRULE: prefix, DTSTART, UNTIL or COUNT. Times are the host\'s local time unless --timezone names a zone.',
      TRIGGER_REPEATS_NOTE,
      'When --repo is omitted, the CLI uses the enclosing Loom worktree when one can be resolved from cwd.',
      'Use --project, or --project-host-setup, to run on a specific project host setup. --project takes the project id or the display name from `loom project list`, and --host is only needed when the project is set up on more than one host.',
      '--host takes local, ssh:<target-id>, runtime:<environment-id>, or the bare host name `loom host list` prints for any of them.',
      'Use --source-context with a JSON TaskSourceContext when task/provider data should come from a specific host/account; pass null on edit to clear it.',
      'Use --workspace to run in an existing worktree. With --repo or a project target, the automation creates a new worktree per run; with no target, a local create runs in the current Loom worktree unless you pass --workspace-mode new-per-run.',
      'Use --setup run|skip for repository setup on new-per-run automations. Explicit choices override the repository setup policy and need a host running current Loom. When omitted on create, no choice is saved; current Loom skips setup.',
      'Use --precheck to run a command only before scheduled runs; exit code 0 continues, any other exit, error, or timeout skips the run.',
      'Use --precheck-timeout <seconds> to set the time limit (default 60 seconds). Skips appear in Loom run history and loom automations runs --id <automation-id> as skipped_precheck.',
      'Run now in Loom and loom automations run intentionally bypass the precheck so you can test or override the scheduled condition.',
      'Use --reuse-session only with existing-workspace automations to submit later runs to the previous live automation session when it is still available. Use --fresh-session to disable reuse.',
      "Use --bot <name> to run as a bot, in its folder with its agent; --provider and the project flags do not apply. --runs-in new (default) starts a new conversation each run, except that one made from a chat other than its Home Chat runs in that chat, so its results reach whoever asked there, and one made from a group room runs in that room as its owner's post; chat continues the bot's Chat; chat:<id> (from `loom bot chats`) continues that chat, and a run fails if it was closed. --results-to says where the result goes: chat (the default), thread, none, channel:<channel> (a #name, link or id), or linear:<issue> (a bot on Linear; ENG-123 or a link); keep the default unless asked for another place. thread answers in the Slack thread, pull request or issue the event happened on, where the run can also post updates with `loom bot reply`; it is the default for an automation that only Slack, GitHub or Linear events start, and needs --runs-in new. create and show print where the result goes as `results to:`.",
      'Use --on "<source>.<event> [in=<place>,<place>] [subject=<one>] [contains="<text>"] [from=<people>] [except=<people>]" (repeatable, bots only) to start a run each time the event happens, whoever does it (from= narrows it to some people, by @name or id, and except= leaves some out; project= keeps a Linear rule to issues in those projects; on=mine keeps a slack.reaction to reactions on your own messages); it takes the place of --trigger, and both together are refused (make two automations for a schedule and events). `loom automations trigger-options` lists the events, and `loom bot connectors` the bot\'s workspaces and teams as refs for in=.',
      "Use --agent <agent> [--model <id>] [--effort <level>] (bots only, with --runs-in new) to run a bot's automation on another agent or model than the bot's own; it keeps the bot's folder, memory, connectors and results. Use it instead of a project automation when a bot's job needs another model. Without --agent, --model and --effort apply to the bot's current agent.",
      'Use --item <n> (bots only) to link the automation to your item n, so the item shows what will wake you for it.',
      "Use --once (bots only) for a wait: it runs a single time, on the first matching --on event, and is then deleted. Add --by <ISO time> to also run it at that time if no event came first; the run's prompt then says the deadline came. Without --by it wakes on the event, or once after 7 days if nothing came. With --runs-in chat or no run target, a wait runs in the chat that made it (or the bot's Chat if made elsewhere, or if that chat is closed when it fires) and reports there; one made while replying in a thread answers in that thread, so leave out --runs-in and --results-to for it (and --agent, --model and --effort: it runs on that chat's agent): with --runs-in new or chat:<id> it won't answer in that thread. --results-to channel:<channel> or linear:<issue> adds a copy of the result there (in a channel, a new top-level post); none adds none and doesn't stop that thread answer; thread (with --runs-in new) answers in the event's thread, running in the chat that owns it when one is open. With --by and no --on it is a one-time reminder.",
      'Use --extra-agent-args="--model opus --effort high" to add arguments after the host\'s default agent Arguments on each fresh run. Only model, effort, and a few safe options are accepted (Antigravity, Claude, Codex, CodeBuddy, Copilot, Cursor, Grok, OMP, Pi); extras cannot be combined with --reuse-session. On edit, --extra-agent-args= clears them.'
    ],
    examples: [
      'loom automations create --name "Daily review" --trigger daily --prompt "Review open changes" --provider codex',
      'loom automations create --name "Weekday triage" --trigger "0 9 * * 1-5" --prompt "Triage issues" --provider claude --repo my-repo',
      'loom automations create --name "PR review" --trigger hourly --precheck "gh pr list --json number -q .[0].number" --prompt "Review requested PRs" --provider codex',
      'loom automations create --name "Docs pass" --trigger daily --prompt "Tidy the docs" --provider claude --extra-agent-args="--model opus --effort high --add-dir docs"',
      'loom automations create --name "Nora\'s reply in #loom" --bot ranger --once --by <deadline, as YYYY-MM-DDTHH:MM:SS±HH:MM> --prompt "Tell me what Nora said; if the deadline came first, remind me he hasn\'t replied" --on "slack.message subject=<thread link> from=@nora"',
      'loom automations create --name "Stretch break" --bot ranger --once --by <now plus 10 minutes, as YYYY-MM-DDTHH:MM:SS±HH:MM> --prompt "Remind me to stretch"',
      'loom automations create --name "Stall investigator" --bot ranger --trigger "*/30 * * * *" --agent codex --model gpt-6.1-terra --effort high --results-to channel:C0123ABCD --prompt "Investigate stalls"',
      'loom automations create --name "Deploy pings" --bot ranger --prompt "Answer the deploy question" --on "slack.mentioned in=C0123ABCD contains=deploy"'
    ],
    repeatableFlags: ['on']
  },
  {
    path: ['automations', 'watch-pr'],
    summary: 'Wait on a pull request until its next step is due',
    usage:
      'loom automations watch-pr <owner/repo#n> --bot <name> [--by <time> | --for <length>] [--prompt <text>] [--name <name>] [--agent <agent> [--model <id>] [--effort <level>]] [--runs-in new|chat|chat:<id>] [--results-to chat|thread|none|channel:<channel>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'pr',
      'by',
      'for',
      'prompt',
      'name',
      'bot',
      'agent',
      'model',
      'effort',
      'runs-in',
      'results-to'
    ],
    positionalArgs: ['pr'],
    notes: [
      "One --once wait (see `loom automations create --help`) on github.ci_finished (ci_passed and ci_failed where the bot's Loom Cloud doesn't send it yet), pr_conflicted, pr_merged, pr_closed, review, review_comment and comment for that pull request. It runs once, on the first of them, and is then deleted; to keep watching, run watch-pr again.",
      'It also runs at its deadline if nothing came first: 2 hours after it is made, unless --by <ISO time> or --for <length> (45m, 2h, 1h30m, up to a year) says otherwise. That run is told the deadline came, and to read the pull request fresh before acting.',
      "With --runs-in chat or no run target, the wait stays in the bot chat that made it and falls back to the bot's Home Chat if needed.",
      'The name defaults to "PR <owner/repo#n>". Without --prompt, the run reads the pull request and says what it needs next.'
    ],
    examples: [
      'loom automations watch-pr stablyai/loom#482 --bot ranger --prompt "Fix what fails, then say when it is ready to merge"',
      'loom automations watch-pr https://github.com/iifor/Loom/pull/482 --bot ranger --for 45m'
    ]
  },
  {
    path: ['automations', 'edit'],
    summary: 'Edit a Loom automation',
    usage:
      'loom automations edit <id> [--name <name>] [--trigger <preset|cron|rrule|none>] [--on "<source>.<event> ..."|none]... [--setup run|skip] [--agent <agent>|bot] [--model <id>] [--effort <level>] [--runs-in new|chat|chat:<id>] [--results-to chat|thread|none|channel:<channel>|linear:<issue>] [--once [--by <time>]] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'id',
      'name',
      'prompt',
      'provider',
      'extra-agent-args',
      'on',
      'agent',
      'model',
      'effort',
      'runs-in',
      'results-to',
      'once',
      'by',
      ...AUTOMATION_PRECHECK_FLAGS,
      ...AUTOMATION_TARGET_FLAGS,
      ...AUTOMATION_SCHEDULE_FLAGS,
      ...AUTOMATION_STATE_FLAGS
    ],
    booleanFlags: ['once', ...AUTOMATION_STATE_SWITCHES],
    positionalArgs: ['id'],
    repeatableFlags: ['on'],
    notes: [
      "--on replaces the bot automation's events; --on none removes them. --trigger none removes the schedule, leaving its events.",
      '--runs-in and --results-to change where a bot automation runs and where its results go, as on create; the automation keeps its id and run history.',
      "--agent, --model and --effort change a bot automation's own agent: --model or --effort alone keeps its agent and other choices; another --agent starts that agent on its defaults; --agent bot goes back to the bot's agent.",
      'Use --setup run|skip only for new-per-run automations. Omit it to preserve the saved setup choice.',
      'Omit --precheck to keep the saved precheck and its timeout; pass --precheck-timeout alone to retime the saved command, or --precheck "" to remove the precheck.',
      'Omit --base-branch to keep the saved base branch; pass --base-branch= or --base-branch "" to go back to the repository default base (--base-branch= is safer on Windows PowerShell 5.1).'
    ],
    examples: [
      'loom automations edit 2f9e... --disabled',
      'loom automations edit --id 2f9e... --trigger "30 * * * *" --json',
      'loom automations edit 2f9e... --extra-agent-args=',
      'loom automations edit 2f9e... --on "slack.mentioned in=C0123ABCD" --on "slack.reaction in=C0123ABCD contains=:rocket:"',
      'loom automations edit 2f9e... --runs-in chat --results-to channel:C0123ABCD',
      'loom automations edit 2f9e... --agent bot'
    ]
  },
  {
    path: ['automations', 'trigger-options'],
    summary: 'List the events a bot automation can start on',
    usage:
      'loom automations trigger-options [--bot <name>] [--source slack|github|linear] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'source', 'bot'],
    notes: ["Use --bot to see which sources that bot's connectors let it start on."],
    examples: [
      'loom automations trigger-options --bot Ranger',
      'loom automations trigger-options --source github'
    ]
  },
  {
    path: ['automations', 'remove'],
    aliases: [['automations', 'delete']],
    destructive: true,
    summary: 'Remove a Loom automation and its run history',
    usage: 'loom automations remove <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    positionalArgs: ['id'],
    examples: ['loom automations remove 2f9e...', 'loom automations remove --id 2f9e... --json']
  },
  {
    path: ['automations', 'run'],
    summary: 'Run a Loom automation now',
    usage: 'loom automations run <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id'],
    positionalArgs: ['id'],
    notes: [
      'Use the full automation UUID from loom automations list; shortened prefixes are not accepted.',
      'Like Run now in Loom, this manually starts a run without executing the precheck; prechecks gate scheduled runs only.',
      'A queued or dispatching run has been accepted but may not have a workspace or terminal yet. Use loom automations runs --id <automation-id> to follow its progress.'
    ],
    examples: [
      'loom automations run 497bafa9-5a97-4f85-9e48-2b211b8f31fa',
      'loom automations run --id 497bafa9-5a97-4f85-9e48-2b211b8f31fa --json'
    ]
  },
  {
    path: ['automations', 'cancel-run'],
    summary: 'Cancel an automation run Loom still shows as running',
    usage: 'loom automations cancel-run <automation-id> --run <run-id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'run'],
    positionalArgs: ['id'],
    notes: [
      'Marks a started (dispatched) run as failed so it no longer counts as running, for example one a Loom restart left stuck. A run still starting is refused until it has started. It does not stop an agent that is still working; close its chat or terminal for that.',
      'A run that already finished is left as it is.'
    ],
    examples: ['loom automations cancel-run 2f9e... --run 8c1d... --json']
  },
  {
    path: ['automations', 'runs'],
    summary: 'List automation run history',
    usage:
      'loom automations runs [--id <automation-id>] [--limit <n>] [--cursor <cursor>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'limit', 'cursor'],
    notes: [
      'Without --limit or --cursor, reads the whole history in pages, so a large history from a paired server still fits in its replies.',
      'With --limit or --cursor, prints one page (newest first, at most 100 runs) and its nextCursor; pass that as --cursor for the next page.'
    ],
    examples: [
      'loom automations runs',
      'loom automations runs --id 2f9e... --json',
      'loom automations runs --limit 20 --json'
    ]
  }
]
