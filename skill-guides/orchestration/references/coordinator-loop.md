# Coordinator loop

## Task DAGs

A Task needs a Run, so create one first. Workers editing the same files at once
need separate workspaces.

```text
LOOM orchestration run-create --environment local --objective "<goal>"
LOOM orchestration task-create --environment local --spec "<dependent work>" --deps <json_array>
LOOM orchestration task-list --environment local --ready --brief
LOOM orchestration worker-start --environment local --task <task_id> --worktree current --agent <agent>
```

On every wake, start the Tasks `task-list --ready` shows.

## Sending work back

When a check Task (such as a test or review) finds that a completed Task's work
fails, send it back instead of reopening Tasks by hand:

```text
LOOM orchestration task-send-back --task <check_task_id> --to <work_task_id> --reason-file <path> --max-rounds <n>
```

The reason is appended to the work Task's spec and the check Task waits on it
again, so start a worker for the work Task; the check runs again when it
completes. Past `--max-rounds` (default 2) nothing reopens and Loom opens a
decision gate on the work Task: ask the user, then resolve the gate.

## Several Runs

A later `run-create` keeps your earlier Runs: their mail still wakes you, but
commands without `--run` use the newest Run, so pass `--run <id>` for an earlier
one. `run-use` keeps only the Run it names.
