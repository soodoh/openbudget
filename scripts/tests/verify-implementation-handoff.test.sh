#!/usr/bin/env bash
set -euo pipefail

gate="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/verify-implementation-handoff.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
repo="$tmp/repo"
lane="$tmp/worktree with spaces"

git init -q -b integration "$repo"
git -C "$repo" config user.name 'Handoff Test'
git -C "$repo" config user.email 'handoff@example.test'
git -C "$repo" config core.hooksPath /dev/null
git -C "$repo" commit -qm base --allow-empty
git -C "$repo" worktree add -q -b assigned "$lane"

mkdir "$tmp/bin"
cat > "$tmp/bin/bun" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$PWD" "$*" >> "$SMOKE_LOG"
echo "smoke output"
exit "${SMOKE_EXIT:-0}"
EOF
chmod +x "$tmp/bin/bun"
export PATH="$tmp/bin:$PATH" SMOKE_LOG="$tmp/smoke.log"

run_gate() {
	(cd "$lane" && bash "$gate" "$@") > "$tmp/stdout" 2> "$tmp/stderr"
}

expect_failure() {
	local diagnostic=$1
	shift
	if run_gate "$@"; then
		printf 'expected failure: %s\n' "$diagnostic" >&2
		exit 1
	fi
	grep -Fq "$diagnostic" "$tmp/stderr"
	test ! -s "$tmp/stdout"
}

expect_receipt() {
	local smoke=$1 commit
	commit=$(git -C "$lane" rev-parse HEAD)
	printf '{"commit":"%s","smoke":"%s"}\n' "$commit" "$smoke" | cmp - "$tmp/stdout"
}

expect_failure 'assigned branch' wrong integration
expect_failure 'no new commits' assigned integration

printf 'notes\n' > "$lane/notes.md"
expect_failure 'worktree is not clean' assigned integration
git -C "$lane" add notes.md
expect_failure 'worktree is not clean' assigned integration
git -C "$lane" commit -qm notes

run_gate assigned integration
expect_receipt skipped
test ! -e "$SMOKE_LOG"

run_gate assigned integration --smoke
expect_receipt passed
printf '%s\n' "$(cd "$lane" && pwd -P)" 'run test:smoke' | cmp - "$SMOKE_LOG"
rm "$SMOKE_LOG"

for path in "apps/web/src/routes/api/budgets/\$budgetId.ts" apps/web/src/lib/contracts/planning.ts; do
	mkdir -p "$lane/$(dirname "$path")"
	printf 'export {};\n' > "$lane/$path"
	git -C "$lane" add -- "$path"
	git -C "$lane" commit -qm 'change HTTP contract'
	run_gate assigned integration
	expect_receipt passed
	printf '%s\n' "$(cd "$lane" && pwd -P)" 'run test:smoke' | cmp - "$SMOKE_LOG"
	rm "$SMOKE_LOG"
	# Move the base forward so the next case tests its path independently.
	git -C "$repo" merge -q --ff-only assigned
done

git -C "$lane" rm -q -- apps/web/src/lib/contracts/planning.ts
git -C "$lane" commit -qm 'remove contract'
SMOKE_EXIT=1 expect_failure 'production smoke failed' assigned integration
printf '%s\n' "$(cd "$lane" && pwd -P)" 'run test:smoke' | cmp - "$SMOKE_LOG"
rm "$SMOKE_LOG"

git -C "$repo" commit -qm 'advance integration' --allow-empty
expect_failure 'does not contain the integration tip' assigned integration
test ! -e "$SMOKE_LOG"

printf 'Implementation handoff tests passed.\n'
