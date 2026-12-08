# Implementing a spec with subagents

Repo conventions layered on `/implement-spec` and on any skill run by a background subagent. The upstream skills stay unedited; this file carries the local overrides.

## Orchestrator

- **Exploration notes:** have the exploration agent also list the **shared helpers** two or more tickets will need (for example, walking every ID a record references, or the outcome function both a preview and an apply use). Name the first ticket in the task graph that needs each one, and tell that ticket's implementer to build it as a shared module for later tickets to reuse.
- **Merging a finished ticket:** run `scripts/merge-into-integration.sh --push <ticket-branch> <integration-branch>` yourself. It fast-forwards the integration branch without touching the main checkout. Spawn a **merger subagent** only on its non-zero exits:
  - `2`: the integration branch moved since the ticket last merged it, so a real merge is needed.
  - `3`: the ticket was built on the wrong base. Send it back to its implementer to reset onto the integration branch and redo the work.
  - `4`: the ticket worktree has uncommitted changes. Send it back to its implementer to commit them.
- **Spec divergences:** settle a divergence an implementer reports before starting any ticket that depends on it.

## Implementer subagent

- **Worktree base:** an `isolation: worktree` checkout starts from the main checkout's HEAD, usually `main`. Make the first command `git reset --hard <integration-branch>`, before reading or editing anything.
- **Spec wins:** where the ticket narrows or contradicts its parent spec, implement the spec and list the divergence in your report.
- **Test seams without a user:** when a skill (such as `tdd`) asks you to confirm test seams with the user and you are a subagent that cannot ask, take the seams from the ticket's acceptance criteria plus [behavior coverage](../../apps/web/TESTING.md#behavior-coverage). List the seams you chose, one line each, in your report, then proceed.
