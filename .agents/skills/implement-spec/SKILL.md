---
name: implement-spec
description: "Implement the result of /to-spec and /to-tickets in code."
disable-model-invocation: true
---

You have been provided a spec. This spec should have tickets associated with it, describing how to implement the spec.

The issue tracker should have been provided to you. If not, tell the user to run `/setup-matt-pocock-skills`.

The goal is the entire spec implemented on a single **integration branch**, with every ticket resolved the way the issue tracker closes work.

The tickets are not a list of steps. They are a **task graph** with blocking relationships between them. This means there is always a **frontier** of tickets which are ready to be grabbed.

Start every subagent with a fresh context window.

Communication to and from subagents should be sparse. Communicate primarily through **context pointers**: to the spec, tickets, research notes, and previous commits. Don't duplicate information already available via pointers.

**Implementer subagents** should be run in the background where possible for maximum concurrency.

## Steps

1. Read the spec and tickets to understand the task graph.

2. (optional) Use an **exploration subagent** to conduct any exploration required by the tickets - relevant codebase files or external documentation. Ensure the exploration subagent can save files - it should save its markdown notes in a directory outside the repo, accessible by all future subagents. This lets **implementer subagents** focus on implementation rather than exploration.

3. Create the integration branch. If the issue tracker closes work through PRs, or the user asks for one, open a draft PR after the first merge in step 5 (a branch with no commits ahead of main can't open one), marked as closing the spec and tickets.

4. Use a fresh **implementer subagent** for each ticket, each in its own worktree on its own branch. Each implementer subagent:
   - confirms its worktree is based on the integration branch before starting, and resets onto it if not;
   - calls the Skill tool with `tdd` to build the ticket;
   - flags HTTP contract changes outside the routes and contracts directories;
   - commits its work and leaves a clean worktree for handoff.

5. **Integrate the handoff.** In the assigned worktree, run the integration checkout's `scripts/integrate-implementation-handoff.sh <integration-worktree> <assigned-branch> <integration-branch> [--smoke]` (Git 2.38+, jq). Use the paths and branches from the dispatch. The script serializes handoffs, merges the current integration tip into the assigned branch when clean, runs the existing gate, then fast-forwards integration to the gate's exact commit. Use the JSON `commit` as the merged revision (`structuredOutput.commit` from a Pi JSON post-run gate); no separate merger agent is needed.
   - The gate runs smoke for API route or contract changes. Pass `--smoke` if the brief or result flags HTTP contract changes elsewhere. For a post-run gate specified before you can read the implementer's report, pass `--smoke` unless the dispatch can rule out those changes. Allow time for queued handoffs (up to five minutes for the lock, plus validation).
   - On source conflicts or concurrent Drizzle changes, reconcile only the assigned worktree, then retry the same command. For Drizzle, preserve custom SQL and use `scripts/resequence-drizzle-migration.sh` after merging; review its backup, reapply custom SQL, and run migration tests. A failed check leaves integration unchanged. If a killed handoff leaves a lock, confirm no handoff is active before removing the lock directory named in the timeout error.

6. If this changes the **frontier** of available tickets, kick off more **implementer subagents** to work on the new tickets. This allows for maximum concurrency.

7. Once all tickets are complete, call the Skill tool with `code-review` on the integration branch. If fixes are needed, make them in a single fresh **implementer subagent**. Gate and merge its commit using step 5, including the smoke check for HTTP contract changes.

8. If a draft PR exists, mark it ready for review. Otherwise, resolve each ticket the way the issue tracker closes work, and report the integration branch.

9. Clean up all **implementer subagent** worktrees.
