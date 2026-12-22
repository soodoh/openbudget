#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
lefthook="$root/node_modules/.bin/lefthook"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Keep the caller's git and lefthook settings out of the scratch repo.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE LEFTHOOK LEFTHOOK_EXCLUDE
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com

# Stub `bun run typecheck` to fail while any file under apps/web contains
# TYPE_ERROR. `bunx` (Biome) always passes.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/bun" <<'STUB'
#!/usr/bin/env bash
[[ "$*" == 'run typecheck --output-logs=errors-only' ]] || exit 64
echo typecheck >> "$CALLS_LOG"
if grep -rqs TYPE_ERROR apps/web; then
	echo "error TS2322: Type 'string' is not assignable to type 'number'."
	exit 2
fi
STUB
printf '#!/usr/bin/env bash\n' > "$tmp/bin/bunx"
chmod +x "$tmp/bin/bun" "$tmp/bin/bunx"
export PATH="$tmp/bin:$PATH"
export CALLS_LOG="$tmp/calls.log"

# A scratch repo running the repo's real lefthook.yml as its pre-commit hook.
repo="$tmp/repo"
git init -q "$repo"
mkdir -p "$repo/apps/web/src" "$repo/docs" "$tmp/hooks"
cp "$root/lefthook.yml" "$repo/lefthook.yml"
for file in apps/web/src/a.ts apps/web/src/b.ts apps/web/src/c.ts docs/guide.md \
	package.json bun.lock turbo.json; do
	echo ok > "$repo/$file"
done
git -C "$repo" add -A
git -C "$repo" commit -qm initial
printf '#!/bin/sh\nexec "%s" run pre-commit --no-auto-install\n' "$lefthook" > "$tmp/hooks/pre-commit"
chmod +x "$tmp/hooks/pre-commit"
git -C "$repo" config core.hooksPath "$tmp/hooks"

fail() {
	printf '%s\n' "$1" >&2
	cat "$tmp/output" >&2
	exit 1
}

# commit <label> <typechecked|skipped> runs `git commit` on what is staged.
commit() {
	local label=$1 want=$2 got=skipped
	: > "$CALLS_LOG"
	git -C "$repo" commit -qm "$label" > "$tmp/output" 2>&1 || fail "$label: commit was rejected"
	[[ ! -s $CALLS_LOG ]] || got=typechecked
	[[ $got == "$want" ]] || fail "$label: want $want, got $got"
}

# A type error in the tree being committed rejects the commit and shows why.
echo TYPE_ERROR > "$repo/apps/web/src/a.ts"
git -C "$repo" add -A
before=$(git -C "$repo" rev-parse HEAD)
if git -C "$repo" commit -qm broken > "$tmp/output" 2>&1; then
	fail 'type error: commit was accepted'
fi
grep -q 'error TS2322' "$tmp/output" || fail 'type error: tsc output is missing'
[[ $(git -C "$repo" rev-parse HEAD) == "$before" ]] || fail 'type error: HEAD moved'

# One command that fixes the error and then commits succeeds.
bash -c 'echo fixed > "$1/apps/web/src/a.ts" && git -C "$1" commit -qam fix' _ "$repo" \
	> "$tmp/output" 2>&1 || fail 'fix then commit: commit was rejected'

git -C "$repo" rm -q apps/web/src/b.ts
commit 'delete under apps/web' typechecked

git -C "$repo" mv apps/web/src/c.ts docs/c.ts
commit 'rename out of apps/web' typechecked

for file in package.json bun.lock turbo.json; do
	echo changed > "$repo/$file"
	git -C "$repo" add -A
	commit "change $file" typechecked
done

echo changed > "$repo/docs/guide.md"
git -C "$repo" add -A
commit 'docs only' skipped

echo 'pre-commit typecheck tests passed'
