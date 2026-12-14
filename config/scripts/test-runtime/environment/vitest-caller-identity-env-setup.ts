// Clear the launching terminal’s inherited Loom identity so test branches depend on fixture env, not which agent launched runner.
// Clear the launching terminal's identity too: macOS /etc/zshrc and /etc/bashrc source /etc/{zsh,bash}rc_$TERM_PROGRAM.
for (const name of [
  'LOOM_AGENT_SESSION_ID',
  'LOOM_STRUCTURED_SESSION',
  'LOOM_WORKTREE_ID',
  'LOOM_WORKSPACE_ID',
  'LOOM_RUNTIME_SOURCE_ID',
  'LOOM_RUNTIME_SOURCE_INCARNATION',
  'LOOM_RUNTIME_SOURCE_PROFILE_PATH',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID'
]) {
  delete process.env[name]
}
