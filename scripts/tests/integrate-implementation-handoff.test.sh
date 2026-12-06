#!/usr/bin/env bash
set -euo pipefail

scripts=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
cat > "$tmp/bin/bun" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$PWD" "$*" >> "$SMOKE_LOG"
echo 'production smoke output'
if [[ -n ${SMOKE_STARTED:-} ]]; then
	touch "$SMOKE_STARTED"
	for ((i=0; i<100; i++)); do
		if [[ -e $SMOKE_RELEASE ]]; then break; fi
		sleep 0.1
	done
	test -e "$SMOKE_RELEASE"
fi
exit "${SMOKE_EXIT:-0}"
EOF
REAL_MKDIR=$(command -v mkdir)
export REAL_MKDIR
cat > "$tmp/bin/mkdir" <<'EOF'
#!/usr/bin/env bash
if "$REAL_MKDIR" "$@"; then exit 0; fi
if [[ -n ${WAITING:-} && $1 == */openbudget-integration.lock ]]; then
	touch "$WAITING"
fi
exit 1
EOF
chmod +x "$tmp/bin/bun" "$tmp/bin/mkdir"
export PATH="$tmp/bin:$PATH"

setup() {
	fixture="$tmp/$1"
	integration="$fixture/integration checkout"
	lane="$fixture/assigned checkout"
	export SMOKE_LOG="$fixture/smoke.log"
	mkdir "$fixture"
	git init -q -b integration "$integration"
	git -C "$integration" config user.name 'Handoff Test'
	git -C "$integration" config user.email 'handoff@example.test'
	git -C "$integration" config core.hooksPath /dev/null
	mkdir "$integration/scripts"
	cp "$scripts/verify-implementation-handoff.sh" "$integration/scripts/"
	git -C "$integration" add scripts
	add_commit "$integration" shared.txt 'base'
	git -C "$integration" worktree add -q -b assigned "$lane"
}

add_commit() {
	local checkout=$1 path=$2 content=$3
	mkdir -p "$checkout/$(dirname "$path")"
	printf '%s\n' "$content" > "$checkout/$path"
	git -C "$checkout" add -- "$path"
	git -C "$checkout" commit -qm "change $path"
}

run_handoff() {
	local checkout=$1
	shift
	(cd "$checkout" && bash "$scripts/integrate-implementation-handoff.sh" "$integration" "$@")
}

expect_failure() {
	local diagnostic=$1
	shift
	if run_handoff "$lane" "$@" > "$fixture/stdout" 2> "$fixture/stderr"; then
		printf 'expected failure: %s\n' "$diagnostic" >&2
		exit 1
	fi
	if ! grep -Fq "$diagnostic" "$fixture/stderr"; then
		printf 'missing diagnostic: %s\n' "$diagnostic" >&2
		cat "$fixture/stderr" >&2
		exit 1
	fi
	test ! -s "$fixture/stdout"
}

expect_receipt() {
	local checkout=$1 smoke=$2 receipt=$3 commit
	commit=$(git -C "$checkout" rev-parse HEAD)
	jq -e --arg commit "$commit" --arg smoke "$smoke" \
		'. == {commit:$commit,smoke:$smoke}' "$receipt" >/dev/null
}

expect_unchanged() {
	local checkout=$1 head=$2
	test "$(git -C "$checkout" rev-parse HEAD)" = "$head"
	test -z "$(git -C "$checkout" status --porcelain)"
}

setup clean
expect_failure 'assigned branch' wrong integration
expect_failure 'integration branch' assigned wrong
expect_failure 'no new commits' assigned integration
add_commit "$lane" 'notes.md' 'work'
base=$(git -C "$integration" rev-parse HEAD)
printf 'dirty\n' > "$integration/untracked"
expect_failure 'integration worktree is not clean' assigned integration
rm "$integration/untracked"
printf 'dirty\n' > "$lane/untracked"
expect_failure 'assigned worktree is not clean' assigned integration
rm "$lane/untracked"
expect_unchanged "$integration" "$base"
run_handoff "$lane" assigned integration > "$fixture/stdout"
expect_receipt "$lane" skipped "$fixture/stdout"
expect_unchanged "$integration" "$(git -C "$lane" rev-parse HEAD)"
test ! -e "$SMOKE_LOG"

setup divergent
add_commit "$lane" apps/web/src/lib/contracts/planning.ts 'export {};'
add_commit "$integration" integration.txt 'parallel work'
base=$(git -C "$integration" rev-parse HEAD)
SMOKE_EXIT=1 expect_failure 'production smoke failed' assigned integration
expect_unchanged "$integration" "$base"
test -z "$(git -C "$lane" status --porcelain)"
git -C "$lane" merge-base --is-ancestor "$base" HEAD
run_handoff "$lane" assigned integration > "$fixture/stdout"
expect_receipt "$lane" passed "$fixture/stdout"
expect_unchanged "$integration" "$(git -C "$lane" rev-parse HEAD)"
grep -Fxq 'run test:smoke' "$SMOKE_LOG"

setup mismatched_receipt
base=$(git -C "$integration" rev-parse HEAD)
add_commit "$integration" scripts/verify-implementation-handoff.sh "echo '{\"commit\":\"$base\",\"smoke\":\"skipped\"}'"
base=$(git -C "$integration" rev-parse HEAD)
add_commit "$lane" candidate.txt 'not the reported commit'
expect_failure 'assigned commit changed during verification' assigned integration
expect_unchanged "$integration" "$base"

setup structural_conflict
add_commit "$lane" shared.txt 'assigned'
add_commit "$integration" shared.txt 'integration'
base=$(git -C "$integration" rev-parse HEAD)
candidate=$(git -C "$lane" rev-parse HEAD)
expect_failure 'reconcile the assigned branch' assigned integration
expect_unchanged "$lane" "$candidate"
expect_unchanged "$integration" "$base"

setup migrations
add_commit "$lane" apps/web/drizzle/0015_assigned.sql 'UPDATE target SET funded = 12;'
add_commit "$integration" apps/web/drizzle/0015_integration.sql 'ALTER TABLE target ADD COLUMN funded INT;'
base=$(git -C "$integration" rev-parse HEAD)
candidate=$(git -C "$lane" rev-parse HEAD)
expect_failure 'both branches changed Drizzle migrations' assigned integration
expect_unchanged "$lane" "$candidate"
expect_unchanged "$integration" "$base"
grep -Fxq 'UPDATE target SET funded = 12;' "$lane/apps/web/drizzle/0015_assigned.sql"

setup concurrent
add_commit "$lane" first.txt 'first ticket'
second="$fixture/second checkout"
git -C "$integration" worktree add -q -b second "$second"
add_commit "$second" second.txt 'second ticket'
started="$fixture/smoke-started"
release="$fixture/smoke-release"
SMOKE_STARTED="$started" SMOKE_RELEASE="$release" run_handoff "$lane" assigned integration --smoke > "$fixture/first.json" &
first_pid=$!
for ((i=0; i<100; i++)); do
	if [[ -e $started ]]; then break; fi
	if ! kill -0 "$first_pid" 2>/dev/null; then wait "$first_pid"; exit 1; fi
	sleep 0.1
done
test -e "$started"
waiting="$fixture/second-is-waiting"
WAITING="$waiting" run_handoff "$second" second integration > "$fixture/second.json" &
second_pid=$!
for ((i=0; i<100; i++)); do
	if [[ -e $waiting ]]; then break; fi
	if ! kill -0 "$second_pid" 2>/dev/null; then wait "$second_pid"; exit 1; fi
	sleep 0.1
done
test -e "$waiting"
touch "$release"
wait "$first_pid"
wait "$second_pid"
expect_receipt "$lane" passed "$fixture/first.json"
expect_receipt "$second" skipped "$fixture/second.json"
git -C "$second" merge-base --is-ancestor assigned HEAD
expect_unchanged "$integration" "$(git -C "$second" rev-parse HEAD)"

printf 'Implementation integration tests passed.\n'
