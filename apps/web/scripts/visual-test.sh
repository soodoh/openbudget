#!/usr/bin/env bash
set -euo pipefail

usage() {
	cat >&2 <<'EOF'
usage: apps/web/scripts/visual-test.sh <components|app> [options] [filter...]

Suites:
  components              Run Vitest Browser Mode component visual specs
  app                     Build production server and run Playwright E2E visual specs

Options:
  --update                Regenerate reference PNGs for matching specs (requires at least
                          one filter argument before any '--'; refused when GITHUB_ACTIONS
                          is non-empty)
  --repeat <count>        Run the app suite <count> times sequentially against the built
                          server to verify zero-diff repeatability (app suite only)
  -h, --help              Show this help message
EOF
}

fail() {
	printf 'visual-test: %s\n' "$*" >&2
	exit 1
}

if [[ $# -eq 0 ]]; then
	usage
	exit 1
fi

case "$1" in
	-h|--help)
		usage
		exit 0
		;;
	components|app)
		suite="$1"
		shift
		;;
	*)
		fail "unknown suite: $1 (expected 'components' or 'app')"
		;;
esac

update=0
repeat=1
repeat_set=0
filters=()
# Arguments after '--' go to the test runner as they are. They can be option
# values, so they never count as the filter that --update requires.
passthrough=()

while [[ $# -gt 0 ]]; do
	case "$1" in
		-h|--help)
			usage
			exit 0
			;;
		--update)
			update=1
			shift
			;;
		--repeat)
			if [[ $# -lt 2 ]] || ! [[ "$2" =~ ^[1-9][0-9]*$ ]]; then
				fail '--repeat requires a positive integer count'
			fi
			repeat="$2"
			repeat_set=1
			shift 2
			;;
		--)
			shift
			passthrough=("$@")
			break
			;;
		-*)
			fail "unknown option: $1"
			;;
		*)
			filters+=("$1")
			shift
			;;
	esac
done

if [[ "$repeat_set" -eq 1 ]]; then
	if [[ "$suite" != "app" ]]; then
		fail '--repeat is only supported for the app suite'
	fi
	if [[ "$update" -eq 1 ]]; then
		fail '--repeat cannot be combined with --update'
	fi
fi

if [[ "$update" -eq 1 ]]; then
	has_filter=0
	for arg in "${filters[@]}"; do
		if [[ -n "$arg" ]]; then
			has_filter=1
			break
		fi
	done
	if [[ "$has_filter" -eq 0 ]]; then
		fail '--update requires at least one test file filter argument'
	fi
	if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
		fail '--update is refused when GITHUB_ACTIONS is set; run visual-test.sh without --update in GitHub Actions'
	fi
fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
dockerfile="$repo_root/apps/web/scripts/Dockerfile.visual"

tmp="$(mktemp -d)"
container_id=""

cleanup() {
	if [[ -n "$container_id" ]]; then
		docker rm -f "$container_id" >/dev/null 2>&1 || true
	fi
	rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

image_tag="${OPENBUDGET_VISUAL_IMAGE:-openbudget-visual:linux-amd64}"

if [[ -z "${OPENBUDGET_VISUAL_IMAGE:-}" ]]; then
	# Assemble a minimal manifest-only build context so remote DOCKER_HOST builds
	# transfer only lockfiles/manifests and keep dependency layers cached.
	ctx="$tmp/context"
	mkdir -p "$ctx/apps/web" "$ctx/apps/docs" "$ctx/apps/mobile"
	cp "$dockerfile" "$ctx/Dockerfile.visual"
	cp "$repo_root/package.json" "$repo_root/bun.lock" "$repo_root/turbo.json" "$ctx/"
	cp "$repo_root/apps/web/package.json" "$ctx/apps/web/package.json"
	cp "$repo_root/apps/docs/package.json" "$ctx/apps/docs/package.json"
	cp "$repo_root/apps/mobile/package.json" "$ctx/apps/mobile/package.json"

	docker build \
		--platform linux/amd64 \
		-t "$image_tag" \
		-f "$ctx/Dockerfile.visual" \
		"$ctx"
fi

# shellcheck disable=SC2016
container_script='
set -euo pipefail
cd /work/apps/web
rm -rf "visual-results/$VISUAL_SUITE"

snapshot_hashes() {
	local root_dir=$1
	local out_file=$2
	: > "$out_file"
	(
		cd /work
		while IFS= read -r -d "" file; do
			sha256sum "$file" >> "$out_file"
		done < <(find "$root_dir" -path "*/__screenshots__/*.png" -type f -print0 2>/dev/null | sort -z || true)
	)
}

archive_changed_screenshots() {
	local root_dir=$1
	local before_file=$2
	local after_file=/tmp/visual-after.sha256
	snapshot_hashes "$root_dir" "$after_file"
	local changed=()
	while IFS= read -r line; do
		[[ -n "$line" ]] || continue
		if ! grep -Fxq -- "$line" "$before_file"; then
			changed+=("${line#*  }")
		fi
	done < "$after_file"
	if [[ ${#changed[@]} -gt 0 ]]; then
		tar -C /work -cf /tmp/visual-updates.tar "${changed[@]}"
	fi
}

# Vitest writes only the actual and diff PNGs for a mismatch, so put the
# committed reference beside them as the expected image.
export_expected_screenshots() {
	local results_dir=visual-results/components
	local actual relative spec name stem suffix reference
	[[ -d "$results_dir" ]] || return 0
	while IFS= read -r -d "" actual; do
		relative=${actual#"$results_dir"/}
		spec=${relative%/*}
		name=${relative##*/}
		stem=${name%-actual-*}
		suffix=${name##*-actual-}
		reference="${spec%/*}/__screenshots__/${spec##*/}/$stem-$suffix"
		if [[ -f "$reference" ]]; then
			cp "$reference" "${actual%/*}/$stem-expected-$suffix"
		fi
	done < <(find "$results_dir" -type f -name "*-actual-*.png" -print0)
}

if [[ "$VISUAL_SUITE" == "components" ]]; then
	if [[ "$VISUAL_UPDATE" == "1" ]]; then
		snapshot_hashes apps/web/visual /tmp/visual-before.sha256
	fi
	cmd=(bun --bun ./node_modules/.bin/vitest run --config vitest.visual.config.ts)
	if [[ "$VISUAL_UPDATE" == "1" ]]; then
		# Vitest reads the next argument as the value of a bare --update.
		cmd+=(--update=all)
	fi
	if [[ $# -gt 0 ]]; then
		cmd+=("$@")
	fi
	status=0
	"${cmd[@]}" || status=$?
	if [[ "$status" -ne 0 ]]; then
		export_expected_screenshots || true
		exit "$status"
	fi
	if [[ "$VISUAL_UPDATE" == "1" ]]; then
		archive_changed_screenshots apps/web/visual /tmp/visual-before.sha256
	fi
else
	if [[ "$VISUAL_UPDATE" == "1" ]]; then
		snapshot_hashes apps/web/e2e /tmp/visual-before.sha256
	fi
	bun --bun vite build --logLevel warn
	cmd=(./node_modules/.bin/playwright test --config playwright.visual.config.ts)
	if [[ "$VISUAL_UPDATE" == "1" ]]; then
		cmd+=(--update-snapshots=all)
	fi
	if [[ $# -gt 0 ]]; then
		cmd+=("$@")
	fi
	for ((i = 1; i <= VISUAL_REPEAT; i++)); do
		if [[ "$VISUAL_REPEAT" -gt 1 ]]; then
			printf "\n=== Visual app suite repeat %d/%d ===\n" "$i" "$VISUAL_REPEAT"
		fi
		"${cmd[@]}"
	done
	if [[ "$VISUAL_UPDATE" == "1" ]]; then
		archive_changed_screenshots apps/web/e2e /tmp/visual-before.sha256
	fi
fi
'

create_args=(
	--platform linux/amd64
	--network none
	--shm-size=1g
	-e "VISUAL_SUITE=$suite"
	-e "VISUAL_UPDATE=$update"
	-e "VISUAL_REPEAT=$repeat"
	-e "GITHUB_ACTIONS=${GITHUB_ACTIONS:-}"
	"$image_tag"
	bash -lc "$container_script" --
)
if [[ "${#filters[@]}" -gt 0 ]]; then
	create_args+=("${filters[@]}")
fi
if [[ "${#passthrough[@]}" -gt 0 ]]; then
	create_args+=("${passthrough[@]}")
fi

container_id="$(docker create "${create_args[@]}")"

# Stream tracked and untracked non-ignored workspace files into /work without
# host bind mounts (compatible with remote DOCKER_HOST / t3code-dind).
git -C "$repo_root" ls-files -z --cached --others --exclude-standard \
	| while IFS= read -r -d '' rel_path; do
		[[ -e "$repo_root/$rel_path" || -L "$repo_root/$rel_path" ]] || continue
		case "$rel_path" in
			apps/web/visual-results/*|apps/web/.output/*|apps/web/test-results/*|apps/web/playwright-report/*|apps/web/.vitest/*)
				continue
				;;
		esac
		printf '%s\0' "$rel_path"
	done \
	| COPYFILE_DISABLE=1 tar -C "$repo_root" --null -T - -cf - \
	| docker cp - "$container_id:/work"

set +e
docker start -a "$container_id"
status=$?
set -e

results_dir="$repo_root/apps/web/visual-results/$suite"
rm -rf "$results_dir"

if [[ "$status" -ne 0 ]]; then
	mkdir -p "$(dirname "$results_dir")"
	if docker cp "$container_id:/work/apps/web/visual-results/$suite" "$results_dir" 2>/dev/null; then
		printf 'visual-test: diff artifacts saved to apps/web/visual-results/%s/\n' "$suite" >&2
	fi
	exit "$status"
fi

if [[ "$update" -eq 1 ]]; then
	if docker cp "$container_id:/tmp/visual-updates.tar" "$tmp/visual-updates.tar" 2>/dev/null; then
		tar -C "$repo_root" -xf "$tmp/visual-updates.tar"
		printf 'visual-test: updated reference PNGs copied into workspace.\n'
	else
		printf 'visual-test: no reference PNGs changed.\n'
	fi
fi
