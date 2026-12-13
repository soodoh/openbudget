# Skill overrides

Repo conventions layered on the vendored `/implement`, `/to-tickets` and `/pr` skills. Where a rule here differs from the skill, the rule here wins. Overrides for `/implement-spec` and background subagents live in [spec-implementation.md](spec-implementation.md).

## `/implement`

1. **Parent spec:** if a ticket names a parent spec, read the sections that define requirements for the ticket before agreeing on test seams or editing.
2. **During implementation:** run typechecking and the affected test files, then commit your work to the current branch. Save the full suite for after review (step 4).
3. **Review:** give code-review's Spec reviewer the ticket and any applicable parent-spec excerpts. Commit any fixes on top.
4. **Full suite:** run the full test suite on the final reviewed commit before pushing or handing off.

## `/to-tickets`

- **Worked acceptance example:** for behavior that depends on another slice, write one worked acceptance example with concrete inputs, the competing rules, and the expected observable result. Pick a case where testing each rule alone could pass but combining them could fail. For example: with $100 to assign, Category A has bills of $10 on the 2nd and $90 on the 20th, and Category B has a $90 bill on the 3rd. The preview funds $10 in A and $90 in B. Put the example in the affected ticket's acceptance criteria.

## `/pr`

- **Closing lines:** end the PR body with one `Closes #<n>` line for each issue the PR closes. Leave the line out when the PR closes nothing. For `/implement-spec`, that means the spec and each ticket.
