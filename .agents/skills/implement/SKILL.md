---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets.

If the user passes a ticket reference, fetch it from the issue tracker and state its title before starting. If the reference is ambiguous, ask.

If a ticket names a parent spec, read the sections that define requirements for the ticket before agreeing on test seams or editing.

Call the Skill tool with "tdd" where possible, at pre-agreed seams.

Run typechecking and the affected test files during implementation, then commit your work to the current branch.

Call the Skill tool with "code-review" to review the work. Give the Spec reviewer the ticket and any applicable parent-spec excerpts. Commit any fixes on top.

Run the full test suite on the final reviewed commit before pushing or handing off.
