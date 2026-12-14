#!/usr/bin/env bash
set -euo pipefail

cd "$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"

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

git diff --stat "${BASE}...${HEAD_REF}" > "${OUT_DIR}/stat.txt"

git diff "${BASE}...${HEAD_REF}" -- . \
	"${EXCLUDES[@]}" \
	':(exclude)**/__tests__/**' \
	':(exclude)**/*.test.ts' \
	':(exclude)**/*.test.tsx' \
	> "${OUT_DIR}/prod.diff"

git diff "${BASE}...${HEAD_REF}" -- \
	'**/__tests__/**' \
	'**/*.test.ts' \
	'**/*.test.tsx' \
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

echo "OUT_DIR=${OUT_DIR}"
echo "EXCLUDED='bun.lock, **/drizzle/meta/**, **/src/routeTree.gen.ts'"
echo "PROD_LINES=$(wc -l < "${OUT_DIR}/prod.diff" | tr -d ' ')"
echo "TEST_LINES=$(wc -l < "${OUT_DIR}/tests.diff" | tr -d ' ')"
