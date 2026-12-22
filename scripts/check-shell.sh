#!/usr/bin/env bash
# Runs ShellCheck on the tracked *.sh files, except the vendored skills in .agents/.
# Outside scripts/tests/*.test.sh it also reports SC2310: a function called in a condition
# runs with set -e off. Tests do that on purpose, to assert failures.
# The file shellcheck.pin beside this script holds "<version> <sha256 of its linux.x86_64.tar.xz>".
# CI's Lint job installs that release. Another version fails in CI and only warns elsewhere.
# Usage: check-shell.sh [repo-root]
set -euo pipefail

root=${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}

fail() {
	printf 'shell check: %s\n' "$*" >&2
	exit 1
}

command -v shellcheck >/dev/null ||
	fail 'shellcheck is required: https://github.com/koalaman/shellcheck#installing'

pin="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/shellcheck.pin"
read -r pinned _ < "$pin" || fail "cannot read $pin"
version_output=$(shellcheck --version) || fail 'cannot run shellcheck --version'
[[ $version_output =~ version:\ ([^[:space:]]+) ]] || fail 'cannot read the ShellCheck version'
installed=${BASH_REMATCH[1]}
if [[ $installed != "$pinned" ]]; then
	mismatch="ShellCheck $installed is installed, but the repo pins $pinned"
	[[ ${CI:-} != true ]] || fail "$mismatch"
	printf 'shell check: warning: %s; CI may report different problems\n' "$mismatch" >&2
fi

cd "$root"
scripts=$(git ls-files -- '*.sh' ':(exclude).agents') || fail 'cannot list the tracked shell scripts'
[[ -n $scripts ]] || fail 'no tracked shell scripts'

tests=()
others=()
while IFS= read -r script; do
	case $script in
		scripts/tests/*.test.sh) tests+=("$script") ;;
		*) others+=("$script") ;;
	esac
done <<< "$scripts"

# --norc keeps a developer's own .shellcheckrc from changing the result.
status=0
if ((${#others[@]})); then
	# check-set-e-suppressed also turns on SC2311 (command substitutions), which is left out.
	shellcheck --norc --enable=check-set-e-suppressed --exclude=SC2311 -- "${others[@]}" || status=1
fi
if ((${#tests[@]})); then
	shellcheck --norc -- "${tests[@]}" || status=1
fi
[[ $status -eq 0 ]] || fail 'ShellCheck reported problems'
printf 'ShellCheck %s passed.\n' "$installed"
