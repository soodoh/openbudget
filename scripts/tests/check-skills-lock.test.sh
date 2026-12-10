#!/usr/bin/env bash
set -euo pipefail

check="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/check-skills-lock.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# lock <root> <name=hash>... writes a version 2 skills-lock.json.
lock() {
	local root=$1 entries=() entry
	shift
	for entry in "$@"; do
		entries+=("$(jq -n --arg name "${entry%%=*}" --arg hash "${entry#*=}" \
			'{($name): {computedHash: $hash, source: "example/skills", sourceType: "github"}}')")
	done
	printf '%s\n' "${entries[@]}" | jq -s '{skills: (add // {}), version: 2}' > "$root/skills-lock.json"
}

# skill <root> <name> [<path>=<content>]... creates a vendored skill folder.
skill() {
	local root=$1 name=$2 file
	shift 2
	mkdir -p "$root/.agents/skills/$name"
	for file in "$@"; do
		mkdir -p "$(dirname "$root/.agents/skills/$name/${file%%=*}")"
		printf '%b' "${file#*=}" > "$root/.agents/skills/$name/${file%%=*}"
	done
}

expect_failure() {
	local root=$1
	shift
	if bash "$check" "$root" >"$tmp/stdout" 2>"$tmp/stderr"; then
		printf 'expected the check to fail in %s\n' "$root" >&2
		exit 1
	fi
	local diagnostic
	for diagnostic in "$@"; do
		grep -Fq -- "$diagnostic" "$tmp/stderr" || {
			printf 'missing diagnostic: %s\n' "$diagnostic" >&2
			cat "$tmp/stderr" >&2
			exit 1
		}
	done
}

# The skills CLI README's test vectors (Lock File Content Hash).
empty=e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
hi=93c36952d8843b33e68ae970ebabcc03e1687c9bb0dd1ecaf357060318952f55
two=b22c4d22aa319d2924312fa18fcbfedc88fa89c74dbd8f298c683e1caf7b7f24

clean="$tmp/clean"
mkdir -p "$clean"
skill "$clean" empty
skill "$clean" hi 'SKILL.md=# hi\n'
skill "$clean" two 'SKILL.md=a\n' 'docs/b.md=b\n'
lock "$clean" "empty=$empty" "hi=$hi" "two=$two"
bash "$check" "$clean" >/dev/null

# Files the installer never copies, and CRLF line endings, leave the hash unchanged.
ignored="$tmp/ignored"
mkdir -p "$ignored"
skill "$ignored" two 'SKILL.md=a\r\n' 'docs/b.md=b\n' 'metadata.json={}\n' 'docs/metadata.json={}\n' \
	'.git/HEAD=ref\n' '__pycache__/x.pyc=\x00\n' 'docs/__pypackages__/x=y\n'
lock "$ignored" "two=$two"
bash "$check" "$ignored" >/dev/null

# A binary file (one containing NUL) keeps its CRLF bytes:
# printf 'SKILL.md\0004\000a\r\n\000' | sha256sum
binary="$tmp/binary"
mkdir -p "$binary"
skill "$binary" raw 'SKILL.md=a\r\n\x00'
lock "$binary" "raw=0d48c7d8136ab86484f2f0bcfb9a6b5ff6e81c134fbfa685952cea0d26a80816"
bash "$check" "$binary" >/dev/null

# A symlink counts as its target, unless it is broken, loops, points into a
# .git folder, or points outside the repository.
links="$tmp/links"
mkdir -p "$links/shared" "$links/.git" "$links/vendor/.Git"
printf 'b\n' > "$links/shared/b.md"
printf 'secret\n' > "$links/.git/config"
printf 'secret\n' > "$links/vendor/.Git/config"
printf 'outside\n' > "$tmp/outside.md"
skill "$links" two 'SKILL.md=a\n'
mkdir -p "$links/.agents/skills/two/docs"
ln -s ../../../../shared/b.md "$links/.agents/skills/two/docs/b.md"
ln -s ../../../.git/config "$links/.agents/skills/two/git.md"
ln -s ../../../vendor/.Git/config "$links/.agents/skills/two/git-case.md"
ln -s "$tmp/outside.md" "$links/.agents/skills/two/outside.md"
ln -s missing.md "$links/.agents/skills/two/broken.md"
ln -s . "$links/.agents/skills/two/loop"
lock "$links" "two=$two"
bash "$check" "$links" >/dev/null

# Only the path inside the repository is checked for .git, not the checkout path.
nested="$tmp/parent/.git/checkout"
mkdir -p "$(dirname "$nested")"
cp -R "$links" "$nested"
bash "$check" "$nested" >/dev/null

edited="$tmp/edited"
cp -R "$clean" "$edited"
printf 'local override\n' >> "$edited/.agents/skills/hi/SKILL.md"
expect_failure "$edited" "hi: files differ from computedHash $hi"

added="$tmp/added"
cp -R "$clean" "$added"
skill "$added" homegrown 'SKILL.md=# mine\n'
expect_failure "$added" 'homegrown: folder has no entry in skills-lock.json'

hidden="$tmp/hidden"
cp -R "$clean" "$hidden"
skill "$hidden" .homegrown 'SKILL.md=# mine\n'
expect_failure "$hidden" '.homegrown: folder has no entry in skills-lock.json'

removed="$tmp/removed"
cp -R "$clean" "$removed"
rm -rf "$removed/.agents/skills/two"
expect_failure "$removed" 'two: locked in skills-lock.json but its folder is missing'

# Every problem is reported, not just the first.
several="$tmp/several"
cp -R "$edited" "$several"
skill "$several" homegrown 'SKILL.md=# mine\n'
rm -rf "$several/.agents/skills/two"
expect_failure "$several" 'hi: files differ' 'homegrown: folder has no entry' 'two: locked in skills-lock.json'

not_object="$tmp/not-object"
cp -R "$clean" "$not_object"
jq '.skills = []' "$clean/skills-lock.json" > "$not_object/skills-lock.json"
expect_failure "$not_object" 'skills-lock.json has no skills object'

# A bad entry between two good ones fails the check instead of hiding the
# entries after it.
malformed="$tmp/malformed"
cp -R "$clean" "$malformed"
jq '.skills = {empty: .skills.empty, hi: "x", two: .skills.two}' "$clean/skills-lock.json" \
	> "$malformed/skills-lock.json"
expect_failure "$malformed" 'every skills-lock.json entry needs a computedHash string'
jq '.skills.hi.computedHash = null' "$clean/skills-lock.json" > "$malformed/skills-lock.json"
expect_failure "$malformed" 'every skills-lock.json entry needs a computedHash string'

old="$tmp/old"
cp -R "$clean" "$old"
jq '.version = 1' "$clean/skills-lock.json" > "$old/skills-lock.json"
expect_failure "$old" 'expected skills-lock.json version 2 (got 1)'

missing_lock="$tmp/missing-lock"
mkdir -p "$missing_lock"
skill "$missing_lock" hi 'SKILL.md=# hi\n'
expect_failure "$missing_lock" 'cannot read skills-lock.json'

printf 'Skills lock tests passed.\n'
