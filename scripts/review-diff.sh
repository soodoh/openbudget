#!/usr/bin/env bash
set -euo pipefail

# A copy outside any repo (as PR reviewers run it) uses the caller's repo. The
# root has its own assignment so that a failed lookup stops the script.
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(git -C "$script_dir" rev-parse --show-toplevel 2>/dev/null || git rev-parse --show-toplevel)"
cd "$root"

BASE="${1:-main}"
HEAD_REF="${2:-HEAD}"
git rev-parse --verify "$BASE" >/dev/null
git rev-parse --verify "$HEAD_REF" >/dev/null

OUT_DIR="$(mktemp -d /tmp/code-review.XXXXXX)"

EXCLUDES=(
	':(exclude)bun.lock'
	':(exclude)**/drizzle/meta/**'
	':(exclude)**/src/routeTree.gen.ts'
)

# prod.diff leaves these out and tests.diff holds only these.
TESTS=(
	'**/__tests__/**'
	'**/*.test.ts'
	'**/*.test.tsx'
	'**/*.test.sh'
	'**/*.smoke.ts'
)

git diff --stat "${BASE}...${HEAD_REF}" > "${OUT_DIR}/stat.txt"

git diff "${BASE}...${HEAD_REF}" -- . \
	"${EXCLUDES[@]}" \
	"${TESTS[@]/#/:(exclude)}" \
	> "${OUT_DIR}/prod.diff"

git diff "${BASE}...${HEAD_REF}" -- \
	"${TESTS[@]}" \
	"${EXCLUDES[@]}" \
	> "${OUT_DIR}/tests.diff"

index_diff() {
	local file="$1"
	local label="$2"
	awk -v label="$label" '
		/^diff --git / {
			if (path != "") printf "%s:%d-%d %s\n", label, start, NR - 1, path
			start = NR
			path = $4
			sub(/^b\//, "", path)
		}
		END {
			if (path != "") printf "%s:%d-%d %s\n", label, start, NR, path
		}
	' "$file"
}

{
	index_diff "${OUT_DIR}/prod.diff" "prod.diff"
	index_diff "${OUT_DIR}/tests.diff" "tests.diff"
} > "${OUT_DIR}/index.txt"

# lock_packages <ref> prints "<key> <version>" for each entry under "packages" in
# bun.lock at <ref>, sorted by key, and nothing when <ref> has no bun.lock.
lock_packages() {
	local ref=$1
	if [[ -n $(git ls-tree --name-only "$ref" -- bun.lock) ]]; then
		git cat-file blob "${ref}:bun.lock" |
			sed -nE 's/^    "([^"]+)": \["(@?[^@"]+)@([^"]+)".*/\1 \3/p' |
			LC_ALL=C sort -k1,1
	fi
}

# The merge base, as in the BASE...HEAD diffs above.
merge_base=$(git merge-base "$BASE" "$HEAD_REF")
old_packages=$(lock_packages "$merge_base")
new_packages=$(lock_packages "$HEAD_REF")
LC_ALL=C join -a 1 -a 2 -e - -o 0,1.2,2.2 \
	<(printf '%s' "$old_packages") <(printf '%s' "$new_packages") |
	awk '
		$2 != $3 {
			printf "%s: %s -> %s\n", $1, $2 == "-" ? "(added)" : $2, $3 == "-" ? "(removed)" : $3
		}
	' > "${OUT_DIR}/lockfile.txt"

echo "OUT_DIR=${OUT_DIR}"
echo "EXCLUDED='bun.lock, **/drizzle/meta/**, **/src/routeTree.gen.ts'"
echo "PROD_LINES=$(wc -l < "${OUT_DIR}/prod.diff" | tr -d ' ')"
echo "TEST_LINES=$(wc -l < "${OUT_DIR}/tests.diff" | tr -d ' ')"
echo "LOCKFILE=${OUT_DIR}/lockfile.txt"
echo "LOCKFILE_LINES=$(wc -l < "${OUT_DIR}/lockfile.txt" | tr -d ' ')"
