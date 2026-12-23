#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
runner="$repo_root/apps/web/scripts/visual-test.sh"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Build a minimal git repository containing the workspace manifests and runner
# script so we can test the real CLI contract with a stubbed `docker` binary.
work="$tmp/repo"
mkdir -p "$work/apps/web/scripts" "$work/apps/web/visual/components" "$work/apps/web/e2e/visual" \
	"$work/apps/docs" "$work/apps/mobile"
cp "$runner" "$work/apps/web/scripts/visual-test.sh"
chmod +x "$work/apps/web/scripts/visual-test.sh"
printf 'FROM scratch\n' > "$work/apps/web/scripts/Dockerfile.visual"
printf '{}\n' > "$work/package.json"
printf '{}\n' > "$work/bun.lock"
printf '{}\n' > "$work/turbo.json"
printf '{}\n' > "$work/apps/web/package.json"
printf '{}\n' > "$work/apps/docs/package.json"
printf '{}\n' > "$work/apps/mobile/package.json"
printf '// spec\n' > "$work/apps/web/visual/components/sample.visual.test.tsx"
printf '// e2e\n' > "$work/apps/web/e2e/visual/login.visual.spec.ts"
printf 'apps/web/visual-results/\n' > "$work/.gitignore"

git -C "$work" init -q -b main
git -C "$work" config user.name 'Visual Test'
git -C "$work" config user.email 'visual@example.test'
git -C "$work" config core.hooksPath /dev/null
git -C "$work" add .
git -C "$work" commit -qm 'init'

# Create a stub `docker` binary that records every invocation and simulates
# `docker create`, `docker cp`, `docker start`, and `docker rm`.
bin_dir="$tmp/bin"
mkdir -p "$bin_dir"
docker_log="$tmp/docker.log"
cat > "$bin_dir/docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
log_file="${STUB_DOCKER_LOG:?}"
printf '%s\n' "$*" >> "$log_file"

subcmd="${1:-}"
shift || true

case "$subcmd" in
	build)
		exit 0
		;;
	create)
		# Save the in-container script so the tests can run it.
		previous=
		for arg in "$@"; do
			if [[ "$previous" == "-lc" && -n "${STUB_SCRIPT_FILE:-}" ]]; then
				printf '%s' "$arg" > "$STUB_SCRIPT_FILE"
			fi
			previous=$arg
		done
		printf 'stub-container-123\n'
		exit 0
		;;
	cp)
		src="${1:-}"
		dst="${2:-}"
		if [[ "$src" == "-" ]]; then
			# Drain stdin tar stream so upstream tar does not receive SIGPIPE.
			cat > /dev/null
			exit 0
		fi
		# Simulate copying failure diff artifacts out of the container.
		if [[ "$src" == *":/work/apps/web/visual-results/"* && -n "${STUB_DIFF_FILE:-}" ]]; then
			mkdir -p "$dst"
			printf 'diff-png' > "$dst/$STUB_DIFF_FILE"
			exit 0
		fi
		# Simulate copying updated reference PNG tar out of the container.
		if [[ "$src" == *":/tmp/visual-updates.tar" && -n "${STUB_UPDATE_TAR:-}" ]]; then
			cp "$STUB_UPDATE_TAR" "$dst"
			exit 0
		fi
		exit 1
		;;
	start)
		exit "${STUB_START_EXIT:-0}"
		;;
	rm)
		exit 0
		;;
	*)
		exit 0
		;;
esac
EOF
chmod +x "$bin_dir/docker"

run_runner() {
	: > "$docker_log"
	(
		cd "$work"
		PATH="$bin_dir:$PATH" STUB_DOCKER_LOG="$docker_log" \
			bash "$work/apps/web/scripts/visual-test.sh" "$@"
	)
}

expect_failure() {
	local diagnostic=$1
	shift
	if run_runner "$@" >"$tmp/stdout" 2>"$tmp/stderr"; then
		printf 'expected failure (%s) for args: %s\n' "$diagnostic" "$*" >&2
		exit 1
	fi
	if ! grep -Fq -- "$diagnostic" "$tmp/stderr"; then
		printf 'expected stderr to contain %q, got:\n%s\n' "$diagnostic" "$(cat "$tmp/stderr")" >&2
		exit 1
	fi
}

# 1. Argument validation
expect_failure 'usage:'
expect_failure 'unknown suite' invalid-suite
expect_failure '--update requires' components --update
expect_failure '--update requires' app --update
expect_failure '--update requires' components --update -- --reporter=verbose
expect_failure '--update requires' app --update -- --project chromium-desktop-1280
expect_failure '--repeat requires a positive integer' app --repeat 0
expect_failure '--repeat requires a positive integer' app --repeat abc
expect_failure '--repeat requires a positive integer' app --repeat
expect_failure '--repeat is only supported for the app suite' components --repeat 2
expect_failure '--repeat cannot be combined with --update' app --repeat 2 --update login

# 2. GITHUB_ACTIONS refuses --update, while non-GHA CI=true allows --update <filter>
if (
	cd "$work"
	PATH="$bin_dir:$PATH" STUB_DOCKER_LOG="$docker_log" \
		GITHUB_ACTIONS=true bash "$work/apps/web/scripts/visual-test.sh" components --update sample \
		>"$tmp/stdout" 2>"$tmp/stderr"
); then
	printf 'expected --update to be refused when GITHUB_ACTIONS=true\n' >&2
	exit 1
fi
grep -Fq 'GITHUB_ACTIONS' "$tmp/stderr"

# Build a fake updated screenshot tar to verify --update copies PNGs back into the workspace.
update_stage="$tmp/update-stage"
mkdir -p "$update_stage/apps/web/visual/components/__screenshots__/sample.visual.test.tsx"
printf 'updated-png-bytes' > "$update_stage/apps/web/visual/components/__screenshots__/sample.visual.test.tsx/card-chromium-linux.png"
tar -C "$update_stage" -cf "$tmp/updates.tar" apps/web/visual/components/__screenshots__/sample.visual.test.tsx/card-chromium-linux.png

: > "$docker_log"
(
	cd "$work"
	env -u GITHUB_ACTIONS \
		CI=true \
		PATH="$bin_dir:$PATH" \
		STUB_DOCKER_LOG="$docker_log" \
		STUB_UPDATE_TAR="$tmp/updates.tar" \
		bash "$work/apps/web/scripts/visual-test.sh" components --update sample
)

# Verify non-GHA CI=true succeeded and wrote the updated PNG back to host workspace.
[[ "$(cat "$work/apps/web/visual/components/__screenshots__/sample.visual.test.tsx/card-chromium-linux.png")" == "updated-png-bytes" ]]

# Verify container invocation contract: linux/amd64, --network none, --shm-size=1g, no bind mounts.
grep -Eq '^build .*--platform linux/amd64' "$docker_log"
grep -Eq '^create .*--platform linux/amd64 .*--network none .*--shm-size=1g' "$docker_log"
if grep -Eq '^create .* (-v|--volume|--mount)\b' "$docker_log"; then
	printf 'unexpected bind mount in docker create:\n%s\n' "$(cat "$docker_log")" >&2
	exit 1
fi
grep -Eq '^cp - stub-container-123:/work$' "$docker_log"
grep -Eq '^start -a stub-container-123$' "$docker_log"
grep -Eq '^rm -f stub-container-123$' "$docker_log"

# 3. Compare-only app --repeat 2 run works even when GITHUB_ACTIONS=true.
: > "$docker_log"
(
	cd "$work"
	GITHUB_ACTIONS=true \
		OPENBUDGET_VISUAL_IMAGE=prebuilt-visual:test \
		PATH="$bin_dir:$PATH" \
		STUB_DOCKER_LOG="$docker_log" \
		bash "$work/apps/web/scripts/visual-test.sh" app --repeat 2 login
)
# When OPENBUDGET_VISUAL_IMAGE is provided, docker build is skipped.
if grep -Eq '^build ' "$docker_log"; then
	printf 'expected docker build to be skipped when OPENBUDGET_VISUAL_IMAGE is set\n' >&2
	exit 1
fi
grep -Fq 'VISUAL_REPEAT=2' "$docker_log"

# 3b. app --update <filter> uses --update-snapshots=changed, so matching PNGs are
# left alone. The explicit value keeps the filter from being read as the option's.
e2e_update_stage="$tmp/e2e-update-stage"
mkdir -p "$e2e_update_stage/apps/web/e2e/visual/__screenshots__/login.visual.spec.ts/chromium-desktop-1280"
printf 'updated-e2e-png' > "$e2e_update_stage/apps/web/e2e/visual/__screenshots__/login.visual.spec.ts/chromium-desktop-1280/login-page.png"
tar -C "$e2e_update_stage" -cf "$tmp/e2e-updates.tar" apps/web/e2e/visual/__screenshots__/login.visual.spec.ts/chromium-desktop-1280/login-page.png

: > "$docker_log"
(
	cd "$work"
	env -u GITHUB_ACTIONS \
		CI=true \
		OPENBUDGET_VISUAL_IMAGE=prebuilt-visual:test \
		PATH="$bin_dir:$PATH" \
		STUB_DOCKER_LOG="$docker_log" \
		STUB_UPDATE_TAR="$tmp/e2e-updates.tar" \
		bash "$work/apps/web/scripts/visual-test.sh" app --update login
)
grep -Fq -- '--update-snapshots=changed' "$docker_log"
[[ "$(cat "$work/apps/web/e2e/visual/__screenshots__/login.visual.spec.ts/chromium-desktop-1280/login-page.png")" == "updated-e2e-png" ]]

# 4. Failure copies diff artifacts out of container into apps/web/visual-results/<suite>/
: > "$docker_log"
if (
	cd "$work"
	OPENBUDGET_VISUAL_IMAGE=prebuilt-visual:test \
		PATH="$bin_dir:$PATH" \
		STUB_DOCKER_LOG="$docker_log" \
		STUB_START_EXIT=1 \
		STUB_DIFF_FILE=login-diff.png \
		bash "$work/apps/web/scripts/visual-test.sh" app
); then
	printf 'expected visual-test.sh to exit non-zero when container run fails\n' >&2
	exit 1
fi
[[ "$(cat "$work/apps/web/visual-results/app/login-diff.png")" == "diff-png" ]]

# 5. Subsequent passing run removes stale host diff artifacts.
: > "$docker_log"
(
	cd "$work"
	OPENBUDGET_VISUAL_IMAGE=prebuilt-visual:test \
		PATH="$bin_dir:$PATH" \
		STUB_DOCKER_LOG="$docker_log" \
		bash "$work/apps/web/scripts/visual-test.sh" app
)
test ! -e "$work/apps/web/visual-results/app"

# 6. Run the in-container script against a fake /work tree and a stub `bun`.
container_script="$tmp/container-script.sh"
OPENBUDGET_VISUAL_IMAGE=prebuilt-visual:test STUB_SCRIPT_FILE="$container_script" \
	run_runner components >/dev/null
fake_work="$tmp/container/work"
fake_tmp="$tmp/container/tmp"
mkdir -p "$fake_work/apps/web" "$fake_tmp"
script=$(sed -e "s#/tmp/#$fake_tmp/#g" -e "s#/work#$fake_work#g" "$container_script")

cat > "$bin_dir/bun" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${STUB_BUN_LOG:?}"
if [[ "$*" == 'run typecheck' ]]; then
	if [[ -n "${STUB_TYPE_ERROR:-}" ]]; then
		printf '%s\n' "$STUB_TYPE_ERROR"
		exit 2
	fi
	exit 0
fi
if [[ -n "${STUB_MISMATCH:-}" ]]; then
	results=visual-results/components/visual/components/sample.visual.test.tsx
	mkdir -p "$results"
	printf 'actual-png' > "$results/card-actual-chromium-linux.png"
	printf 'diff-png' > "$results/card-diff-chromium-linux.png"
fi
if [[ -n "${STUB_PNG:-}" && "$*" == *vitest* ]]; then
	mkdir -p "$(dirname "${STUB_WORK:?}/$STUB_PNG")"
	printf 'regenerated-png' > "$STUB_WORK/$STUB_PNG"
fi
if [[ "$*" == *vitest* ]]; then
	exit "${STUB_RUNNER_EXIT:-0}"
fi
EOF
chmod +x "$bin_dir/bun"
bun_log="$tmp/bun.log"
mkdir -p "$fake_work/apps/web/node_modules/.bin"
cat > "$fake_work/apps/web/node_modules/.bin/playwright" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf 'playwright %s\n' "$*" >> "${STUB_BUN_LOG:?}"
if [[ -n "${STUB_PNG:-}" ]]; then
	mkdir -p "$(dirname "${STUB_WORK:?}/$STUB_PNG")"
	printf 'regenerated-png' > "$STUB_WORK/$STUB_PNG"
fi
exit "${STUB_RUNNER_EXIT:-0}"
EOF
chmod +x "$fake_work/apps/web/node_modules/.bin/playwright"

run_container() {
	local suite=$1 update=$2
	shift 2
	: > "$bun_log"
	PATH="$bin_dir:$PATH" STUB_BUN_LOG="$bun_log" STUB_WORK="$fake_work" GITHUB_ACTIONS="${STUB_GITHUB_ACTIONS:-}" \
		VISUAL_SUITE="$suite" VISUAL_UPDATE="$update" VISUAL_REPEAT=1 \
		bash -c "$script" -- "$@"
}

# A targeted update must not let Vitest take the filter as the --update value.
run_container components 1 sample
grep -Fq -- '--update=all sample' "$bun_log"

# A mismatch exports the committed reference as `expected` and keeps the exit status.
references="$fake_work/apps/web/visual/components/__screenshots__/sample.visual.test.tsx"
mkdir -p "$references"
printf 'reference-png' > "$references/card-chromium-linux.png"
status=0
STUB_MISMATCH=1 STUB_RUNNER_EXIT=3 run_container components 0 || status=$?
[[ "$status" -eq 3 ]]
[[ "$(cat "$fake_work/apps/web/visual-results/components/visual/components/sample.visual.test.tsx/card-expected-chromium-linux.png")" == "reference-png" ]]

# 7. A local run typechecks first, and a type error stops it before any browser
# test or build starts.
for suite in components app; do
	run_container "$suite" 0 >/dev/null
	[[ "$(head -n 1 "$bun_log")" == 'run typecheck' ]]
	[[ "$(wc -l < "$bun_log")" -gt 1 ]]

	status=0
	STUB_TYPE_ERROR='visual/components/sample.visual.test.tsx(1,1): error TS2322' \
		run_container "$suite" 0 >"$tmp/stdout" 2>&1 || status=$?
	[[ "$status" -ne 0 ]]
	grep -Fq 'sample.visual.test.tsx(1,1): error TS2322' "$tmp/stdout"
	[[ "$(cat "$bun_log")" == 'run typecheck' ]]

	# CI has its own typecheck job.
	STUB_GITHUB_ACTIONS=true run_container "$suite" 0 >/dev/null
	if grep -Fxq 'run typecheck' "$bun_log"; then
		printf 'expected no typecheck in GitHub Actions for %s\n' "$suite" >&2
		exit 1
	fi
done

# 8. With --update, a failing run still archives the PNGs that were regenerated,
# and keeps the runner's exit status.
for suite in components app; do
	if [[ "$suite" == components ]]; then
		png=apps/web/visual/components/__screenshots__/passing.visual.test.tsx/card-chromium-linux.png
	else
		png=apps/web/e2e/visual/__screenshots__/passing.visual.spec.ts/chromium-desktop-1280/page.png
	fi
	rm -f "$fake_tmp/visual-updates.tar"
	status=0
	STUB_PNG="$png" \
		run_container "$suite" 0 >/dev/null || status=$?
	[[ "$status" -eq 0 && ! -e "$fake_tmp/visual-updates.tar" ]]
	rm -f "$fake_work/$png"

	status=0
	STUB_PNG="$png" STUB_RUNNER_EXIT=3 run_container "$suite" 1 passing failing >/dev/null || status=$?
	[[ "$status" -eq 3 ]]
	[[ "$(tar -tf "$fake_tmp/visual-updates.tar")" == "$png" ]]
done

# 9. The host copies those PNGs back after a failed --update run, lists them in a
# warning, and still exits non-zero.
for suite in components app; do
	if [[ "$suite" == components ]]; then
		updates="$tmp/updates.tar"
		png=apps/web/visual/components/__screenshots__/sample.visual.test.tsx/card-chromium-linux.png
	else
		updates="$tmp/e2e-updates.tar"
		png=apps/web/e2e/visual/__screenshots__/login.visual.spec.ts/chromium-desktop-1280/login-page.png
	fi
	rm "$work/$png"
	status=0
	OPENBUDGET_VISUAL_IMAGE=prebuilt-visual:test STUB_START_EXIT=3 STUB_UPDATE_TAR="$updates" \
		GITHUB_ACTIONS='' run_runner "$suite" --update sample >"$tmp/stdout" 2>"$tmp/stderr" || status=$?
	[[ "$status" -eq 3 ]]
	[[ -s "$work/$png" ]]
	grep -Fq 'WARNING: the run failed' "$tmp/stderr"
	grep -Fxq "  $png" "$tmp/stderr"
done

# 10. An archive that cannot be extracted is never reported as "nothing changed".
# A directory in the PNG's place makes `tar -x` fail, even as root.
png=apps/web/visual/components/__screenshots__/sample.visual.test.tsx/card-chromium-linux.png
rm "$work/$png"
mkdir "$work/$png"
touch "$work/$png/blocker"
for start_exit in 0 3; do
	status=0
	OPENBUDGET_VISUAL_IMAGE=prebuilt-visual:test STUB_START_EXIT="$start_exit" \
		STUB_UPDATE_TAR="$tmp/updates.tar" GITHUB_ACTIONS='' \
		run_runner components --update sample >"$tmp/stdout" 2>"$tmp/stderr" || status=$?
	if grep -Eq 'no reference PNGs changed|PNGs copied' "$tmp/stdout"; then
		printf 'expected no success message when extraction fails\n' >&2
		exit 1
	fi
	if [[ "$start_exit" -eq 0 ]]; then
		[[ "$status" -ne 0 ]]
	else
		# A failed run keeps its own status and still lists the archived PNGs.
		[[ "$status" -eq "$start_exit" ]]
		grep -Fq 'WARNING: the run failed and extracting' "$tmp/stderr"
		grep -Fxq "  $png" "$tmp/stderr"
	fi
done

printf 'Visual test runner tests passed.\n'
