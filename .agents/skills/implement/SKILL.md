---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets.

If the user passes a ticket reference, fetch it from the issue tracker and state its title before starting. If the reference is ambiguous, ask.

Call the Skill tool with "tdd" where possible, at pre-agreed seams.

Run typechecking and the affected test files during implementation, then commit your work to the current branch.

Call the Skill tool with "code-review" to review the work. Commit any fixes on top.

Run the full test suite on the final reviewed commit before pushing or handing off.
