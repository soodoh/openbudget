# Skill overrides

Repo conventions layered on the vendored `/implement`, `/to-tickets` and `/pr` skills. Where a rule here differs from the skill, the rule here wins. Overrides for `/implement-spec` and background subagents live in [spec-implementation.md](spec-implementation.md).

## `/implement`

1. **Parent spec:** if a ticket names a parent spec, read the sections that define requirements for the ticket before agreeing on test seams or editing.
2. **During implementation:** run typechecking and the affected test files, then commit your work to the current branch. Save the full suite for the final commit (step 4). A `feat`, `fix` or `perf` change to non-test files under `apps/web/src/` or `apps/web/drizzle/` also commits a `.changeset/*.md` for the package `web` before the PR opens (`bun run changeset --empty` if it should not be released).
3. **Review:** skip this step when a later stage runs code-review on the PR (the T3 workflow's pr-lifecycle review stage does), and don't report it as skipped. Otherwise, give code-review's Spec reviewer the ticket and any applicable parent-spec excerpts, and commit any fixes on top.
4. **Full suite:** run the full test suite on the final commit before pushing or handing off, whether or not step 3 ran.

## `/to-tickets`

- **Worked acceptance example:** for behavior that depends on another slice, write one worked acceptance example with concrete inputs, the competing rules, and the expected observable result. Pick a case where testing each rule alone could pass but combining them could fail. For example: with $100 to assign, Category A has bills of $10 on the 2nd and $90 on the 20th, and Category B has a $90 bill on the 3rd. The preview funds $10 in A and $90 in B. Put the example in the affected ticket's acceptance criteria.

## `/pr`

- **Closing lines:** end the PR body with one `Closes #<n>` line for each issue the PR closes. Leave the line out when the PR closes nothing. For `/implement-spec`, that means the spec and each ticket.
