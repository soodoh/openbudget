#!/usr/bin/env bash
set -euo pipefail

test_run="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/test-run.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Fake repo with stub `bun` and `turbo` that record their cwd and arguments.
repo="$tmp/repo"
mkdir -p "$repo/scripts" "$repo/apps/web" "$tmp/bin"
cp "$test_run" "$repo/scripts/test-run.sh"
for tool in bun turbo; do
	cat > "$tmp/bin/$tool" <<'STUB'
#!/usr/bin/env bash
IFS=,
printf '%s|%s|%s\n' "$(basename "$0")" "$PWD" "$*" >> "$CALLS_LOG"
STUB
	chmod +x "$tmp/bin/$tool"
done

export CALLS_LOG="$tmp/calls.log"
export PATH="$tmp/bin:$PATH"

# run_from <dir> [args...] runs the script from <dir> and prints the recorded call.
run_from() {
	local dir=$1
	shift
	: > "$CALLS_LOG"
	(cd "$dir" && bash "$repo/scripts/test-run.sh" "$@")
	cat "$CALLS_LOG"
}

expect_call() {
	local label=$1 want=$2 got=$3
	[ "$got" = "$want" ] || {
		printf '%s: want %s, got %s\n' "$label" "$want" "$got" >&2
		exit 1
	}
}

# No args: whole suite through turbo from the repo root.
expect_call 'no args' "turbo|$repo|test:run" "$(run_from "$repo")"

# File args from the repo root run in apps/web.
want="bun|$repo/apps/web|run,test:run,src/__tests__/lib/x.test.ts"
expect_call 'file arg from root' "$want" "$(run_from "$repo" src/__tests__/lib/x.test.ts)"

# The caller's cwd does not change where file args run.
expect_call 'file arg from apps/web' "$want" "$(run_from "$repo/apps/web" src/__tests__/lib/x.test.ts)"
expect_call 'file arg from /tmp' "$want" "$(run_from /tmp src/__tests__/lib/x.test.ts)"

# Multiple args and args with spaces are forwarded intact.
expect_call 'multiple args' \
	"bun|$repo/apps/web|run,test:run,a.test.ts,-t,two words" \
	"$(run_from "$repo" a.test.ts -t 'two words')"

# The exit status of the forwarded run propagates.
cat > "$tmp/bin/bun" <<'STUB'
#!/usr/bin/env bash
exit 7
STUB
status=0
(cd "$repo" && bash scripts/test-run.sh a.test.ts) || status=$?
expect_call 'exit status' 7 "$status"

printf 'test-run test passed.\n'
