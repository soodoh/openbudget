## Agent skills

Skills in `.agents/skills/` (`.claude/skills/` symlinks there) are vendored and pinned in `skills-lock.json`; `scripts/check-skills-lock.sh` fails CI on any edit. Put local changes to a skill in `docs/agents/`.

### Skill overrides

Running `/implement`, `/to-tickets` or `/pr`: read `docs/agents/skill-overrides.md` first; its rules win over the skill's.

### Issue tracker

Issues and specs are tracked as GitHub Issues in `soodoh/openbudget` via the `gh` CLI. See `docs/agents/issue-tracker.md`. Before editing for a standalone issue, run its [branch preflight](docs/agents/issue-tracker.md#branch-preflight).

### Triage labels

Default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`GLOSSARY.md` and `docs/adr/` at the repo root, created lazily). See `docs/agents/domain.md`.

### Automation

Automated coding workflows (`triage`, `to-tickets`, `implement`, `pr-lifecycle`, `sweep`, `retro`, `arch-review`) run on the self-hosted T3 Code server from [`soodoh/dotfiles`](https://github.com/soodoh/dotfiles) (`dotfiles/personal/t3/workflows/`). Unlabeled or `needs-triage` issues are triaged automatically, `ready-for-agent` issues are implemented in isolated worktrees, and PRs are reviewed and squash-merged after GitHub Actions CI (`ci.yml`) passes (with Protected Paths such as `.github/` requiring explicit approval in T3's Needs You queue).

### Tests

Run a test file from `apps/web` with `bun run test:run <file>`; see [`apps/web/TESTING.md`](apps/web/TESTING.md).

### Register mutation tests

Before proposing test seams for Register mutations, read the [behavior coverage guide](apps/web/TESTING.md#behavior-coverage).

### Subagent implementation

Running `/implement-spec`, or working as a subagent that a skill tells to confirm something with the user: read `docs/agents/spec-implementation.md` first.

### Handoff

For committed work, say whether it is local-only, pushed to a branch, or in a PR (link it). Report verification for the final commit: full suite, targeted checks, or CI pending/not run.

### Workflow scripts

- Reviewing a committed range: run `scripts/review-diff.sh <base> [head]` (head defaults to `HEAD`) to materialize `stat.txt`, `index.txt`, `prod.diff`, `tests.diff`, and `lockfile.txt` (`bun.lock` package version changes).
- Resequencing a Drizzle migration after merging an updated base branch: run `scripts/resequence-drizzle-migration.sh <base-ref> <migration-name>`.

### Instance configuration

- `apps/web/src/server/config.ts` is the only reader of `process.env` (Biome `noProcessEnv`). Add settings there as `OPENBUDGET_*`; secrets are files named by `*_FILE` variables, never env values. In tests, inject config with `mockConfig` / `testConfig` from `apps/web/src/__tests__/test-config.ts` instead of stubbing env.
- Changing `Dockerfile`, `deploy/compose.yaml`, or startup: run `bun run smoke:container` (needs Docker). Operator docs: `docs/self-hosting.md`.
