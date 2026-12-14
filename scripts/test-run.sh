#!/usr/bin/env bash
# Root `bun run test:run`. With no args, run the whole suite through turbo.
# With args (test files, vitest flags), forward them to apps/web: turbo would
# swallow them and run nothing. Every arg goes to vitest, so turbo flags such as
# `--filter=web` are not accepted here; call `turbo run test:run` for those.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ $# -eq 0 ]]; then
	cd "$root"
	exec turbo test:run
fi

cd "$root/apps/web"
exec bun run test:run "$@"
