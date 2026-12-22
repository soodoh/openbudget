#!/usr/bin/env bash
set -euo pipefail

gate="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/ci-gate.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q -b main
git config user.name 'CI Gate Test'
git config user.email 'ci-gate@example.test'
git config core.hooksPath /dev/null
mkdir -p apps/web
printf 'code\n' > apps/web/existing.ts
git add .
git commit -qm base

git switch -qc docs
printf 'notes\n' > README.md
git add README.md
git commit -qm docs

git switch -q main
printf 'unrelated main change\n' > apps/web/another.ts
git add apps/web/another.ts
git commit -qm 'advance main'
[[ $(bash "$gate" pr-scope main docs) == false ]]

git switch -qc web
git rm -q apps/web/existing.ts
git commit -qm 'remove web code'
[[ $(bash "$gate" pr-scope main web) == true ]]

git switch -q main
git switch -qc deploy
mkdir -p deploy
printf 'services: {}\n' > deploy/compose.yaml
git add deploy/compose.yaml
git commit -qm 'change the reference deployment'
[[ $(bash "$gate" pr-scope main deploy) == true ]]

# PR-only paths run web CI for the checks that read them: either half of the dependency
# cooldown, and the Git hooks that the pre-commit typecheck test copies.
for config in bunfig.toml renovate.json lefthook.yml; do
	git switch -q main
	git switch -qc "pr-only-$config"
	printf 'changed\n' > "$config"
	git add "$config"
	git commit -qm "change $config"
	[[ $(bash "$gate" pr-scope main "pr-only-$config") == true ]]
done

expect_failure() {
	local diagnostic=$1
	shift
	if bash "$gate" "$@" >"$tmp/stdout" 2>"$tmp/stderr"; then
		printf 'expected failure: %s\n' "$diagnostic" >&2
		exit 1
	fi
	grep -Fq "$diagnostic" "$tmp/stderr"
	test ! -s "$tmp/stdout"
}

expect_failure 'could not determine which paths changed' pr-scope main missing
bash "$gate" verify success false Lint=skipped Typecheck=skipped Tests=skipped Smoke=skipped Container=skipped Visual=skipped
bash "$gate" verify success true Lint=success Typecheck=success Tests=success Smoke=success Container=success Visual=success
expect_failure 'scope job did not succeed' verify failure '' Lint=skipped
expect_failure 'did not report whether web CI is needed' verify success '' Lint=skipped
for result in failure cancelled skipped ''; do
	expect_failure 'Tests must be success' verify success true Lint=success Typecheck=success "Tests=$result" Smoke=success
	expect_failure 'Visual must be success' verify success true Lint=success Typecheck=success Tests=success Smoke=success Container=success "Visual=$result"
done
expect_failure 'Smoke must be skipped' verify success false Lint=skipped Typecheck=skipped Tests=skipped Smoke=failure
expect_failure 'Visual must be skipped' verify success false Lint=skipped Typecheck=skipped Tests=skipped Smoke=skipped Container=skipped Visual=failure
expect_failure 'Container must be success' verify success true Lint=success Typecheck=success Tests=success Smoke=success Container=failure Visual=success

# Jobs after -- must succeed whatever the web scope is.
bash "$gate" verify success false Lint=skipped Tests=skipped -- Skills=success
expect_failure 'no jobs to verify' verify success true --
bash "$gate" verify success true Lint=success Tests=success -- Skills=success
for result in failure cancelled skipped ''; do
	expect_failure 'Skills must be success' verify success false Lint=skipped -- "Skills=$result"
	expect_failure 'Skills must be success' verify success true Lint=success -- "Skills=$result"
done
expect_failure 'Lint must be success' verify success true Lint=skipped -- Skills=success

printf 'CI gate tests passed.\n'
