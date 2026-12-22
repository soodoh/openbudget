#!/usr/bin/env bash
# Fails when a vendored skill in .agents/skills/ differs from its skills-lock.json pin.
# Local changes to skills belong in docs/agents/, never in the skill files.
# Usage: check-skills-lock.sh [repo-root]
set -euo pipefail

root=${1:-"$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"}
lock="$root/skills-lock.json"
skills="$root/.agents/skills"

fail() {
	printf 'skills lock: %s\n' "$*" >&2
	exit 1
}

if command -v sha256sum >/dev/null; then
	sha256() { sha256sum | cut -d' ' -f1; }
else
	sha256() { shasum -a 256 | cut -d' ' -f1; }
fi

# Hashes a skill folder as the skills CLI does for a version 2 lock
# (README, "Lock File Content Hash"): per file, sorted by path bytes, feed
# path NUL length NUL content into one SHA-256. Text files get CRLF -> LF.
# A symlink counts as its target; links that are broken, loop, point into a
# .git folder, or point outside the repository are left out.
skill_hash() {
	local dir=$1 limit path target length
	limit=$(cd "$root" && pwd -P)
	(
		cd "$dir"
		# find -L skips broken links, and reports loops with a non-zero exit. Only
		# the loop reports are silenced; other errors (permissions, I/O) still show.
		{ find -L . \( -name .git -o -name __pycache__ -o -name __pypackages__ \) -prune \
			-o -type f ! -name metadata.json -print0 \
			2> >(grep -Ev 'File system loop|Too many levels of symbolic links' >&2) || true; } | LC_ALL=C sort -z |
			while IFS= read -r -d '' path; do
				path=${path#./}
				target=$(perl -MCwd=abs_path -e 'print abs_path($ARGV[0])' "$path")
				[[ $target == "$limit"/* ]] || continue
				# Like the CLI, match .git against the path inside the limit, ignoring case.
				[[ /${target#"$limit"/}/ != */.[Gg][Ii][Tt]/* ]] || continue
				# shellcheck disable=SC2094 # Both ends of the pipeline only read the file.
				if tr -d '\000' < "$path" | cmp -s - "$path"; then
					length=$(perl -0777 -pe 's/\r\n/\n/g' "$path" | wc -c)
					printf '%s\0%d\0' "$path" "$length"
					perl -0777 -pe 's/\r\n/\n/g' "$path"
				else
					printf '%s\0%d\0' "$path" "$(wc -c < "$path")"
					cat "$path"
				fi
			done
	) | sha256
}

command -v jq >/dev/null || fail 'jq is required'
jq -e . "$lock" >/dev/null 2>&1 || fail "cannot read skills-lock.json at $lock"
version=$(jq -r '.version' "$lock")
[[ $version == 2 ]] || fail "expected skills-lock.json version 2 (got $version)"
jq -e '.skills | type == "object"' "$lock" >/dev/null || fail 'skills-lock.json has no skills object'
# Check every entry before reading any, so one bad entry cannot end the loop early.
jq -e '.skills | all(.[]; type == "object" and (.computedHash | type == "string"))' "$lock" >/dev/null ||
	fail 'every skills-lock.json entry needs a computedHash string'
entries=$(jq -r '.skills | to_entries[] | [.key, .value.computedHash] | @tsv' "$lock") ||
	fail 'cannot read the skills-lock.json entries'

problems=()
while IFS=$'\t' read -r name expected; do
	[[ -n $name ]] || continue
	if [[ ! -d "$skills/$name" ]]; then
		problems+=("$name: locked in skills-lock.json but its folder is missing")
		continue
	fi
	actual=$(skill_hash "$skills/$name")
	[[ $actual == "$expected" ]] ||
		problems+=("$name: files differ from computedHash $expected (got $actual)")
done <<< "$entries"

if [[ -d $skills ]]; then
	shopt -s dotglob
	for dir in "$skills"/*/; do
		[[ -d $dir ]] || continue
		name=$(basename "$dir")
		jq -e --arg name "$name" '.skills | has($name)' "$lock" >/dev/null ||
			problems+=("$name: folder has no entry in skills-lock.json")
	done
fi

if ((${#problems[@]})); then
	printf 'skills lock: %s\n' "${problems[@]}" >&2
	fail 'vendored skills must match skills-lock.json; put local changes in docs/agents/'
fi
printf 'Vendored skills match skills-lock.json.\n'
