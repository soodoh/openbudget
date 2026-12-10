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

# Hashes a skill folder as the skills CLI does for a version 2 lock
# (README, "Lock File Content Hash"): per file, sorted by path bytes, feed
# path NUL length NUL content into one SHA-256. Text files get CRLF -> LF.
skill_hash() {
	local dir=$1 path length
	(
		cd "$dir"
		find -L . \( -name .git -o -name __pycache__ -o -name __pypackages__ \) -prune \
			-o -type f ! -name metadata.json -print0 | LC_ALL=C sort -z |
			while IFS= read -r -d '' path; do
				path=${path#./}
				if tr -d '\000' < "$path" | cmp -s - "$path"; then
					length=$(perl -0777 -pe 's/\r\n/\n/g' "$path" | wc -c)
					printf '%s\0%d\0' "$path" "$length"
					perl -0777 -pe 's/\r\n/\n/g' "$path"
				else
					printf '%s\0%d\0' "$path" "$(wc -c < "$path")"
					cat "$path"
				fi
			done
	) | sha256sum | cut -d' ' -f1
}

jq -e . "$lock" >/dev/null 2>&1 || fail "cannot read skills-lock.json at $lock"
version=$(jq -r '.version' "$lock")
[[ $version == 2 ]] || fail "expected skills-lock.json version 2 (got $version)"

problems=()
while IFS=$'\t' read -r name expected; do
	if [[ ! -d "$skills/$name" ]]; then
		problems+=("$name: locked in skills-lock.json but its folder is missing")
		continue
	fi
	actual=$(skill_hash "$skills/$name")
	[[ $actual == "$expected" ]] ||
		problems+=("$name: files differ from computedHash $expected (got $actual)")
done < <(jq -r '.skills // {} | to_entries[] | [.key, .value.computedHash] | @tsv' "$lock")

if [[ -d $skills ]]; then
	for dir in "$skills"/*/; do
		[[ -d $dir ]] || continue
		name=$(basename "$dir")
		jq -e --arg name "$name" '.skills // {} | has($name)' "$lock" >/dev/null ||
			problems+=("$name: folder has no entry in skills-lock.json")
	done
fi

if ((${#problems[@]})); then
	printf 'skills lock: %s\n' "${problems[@]}" >&2
	fail 'vendored skills must match skills-lock.json; put local changes in docs/agents/'
fi
printf 'Vendored skills match skills-lock.json.\n'
