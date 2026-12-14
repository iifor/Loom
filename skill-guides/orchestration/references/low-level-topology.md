# Low-level topology

```text
LOOM terminal create --worktree active --title <task_name> --command "<agent_command>" --json
LOOM terminal wait --terminal <handle> --for tui-idle --timeout-ms 60000 --json
LOOM orchestration dispatch --task <task_id> --to <handle> --inject
```

To give a Task to a terminal or chat Loom did not start:

```text
LOOM orchestration worker-start --task <task_id> --terminal <handle> --json
```
