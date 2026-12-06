#!/usr/bin/env bash
set -euo pipefail

resequence="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/resequence-drizzle-migration.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
repo="$tmp/repo"
mkdir -p "$tmp/bin" "$tmp/backups"
git init -q -b base "$repo"
cd "$repo"
git config user.name 'Migration Test'
git config user.email 'migration@example.test'
git config core.hooksPath /dev/null
mkdir -p apps/web/drizzle apps/web/src/db
printf 'kept on integration\n' > apps/web/drizzle/0014_base.sql
git add .
git commit -qm 'base migration'
git switch -qc assigned
printf 'UPDATE target SET amount = 12;\n' > apps/web/drizzle/0014_assigned.sql
printf 'merged schema\n' > apps/web/src/db/schema.ts
git add .
git commit -qm 'assigned migration'
printf '%s\n' '-- uncommitted follow-up' >> apps/web/drizzle/0014_assigned.sql

cat > "$tmp/bin/bunx" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
test "$*" = 'drizzle-kit generate --name resequenced'
test -f drizzle/0014_base.sql
test ! -e drizzle/0014_assigned.sql
test -z "$(git ls-files drizzle/0014_assigned.sql)"
echo 'generation failed' >&2
exit 1
EOF
chmod +x "$tmp/bin/bunx"
if PATH="$tmp/bin:$PATH" TMPDIR="$tmp/backups" bash "$resequence" base resequenced > "$tmp/log" 2>&1; then
	printf 'expected the generator to fail\n' >&2
	exit 1
fi
grep -Fq 'generation failed' "$tmp/log"
backups=("$tmp/backups"/openbudget-drizzle.*)
test "${#backups[@]}" = 1
backup=${backups[0]}
grep -Fq "$backup" "$tmp/log"
committed=$(tar -xOf "$backup/committed.tar" apps/web/drizzle/0014_assigned.sql)
test "$committed" = 'UPDATE target SET amount = 12;'
grep -Fxq -- '-- uncommitted follow-up' "$backup/worktree/0014_assigned.sql"
grep -Fxq 'merged schema' apps/web/src/db/schema.ts
test ! -e apps/web/drizzle/0014_assigned.sql

printf 'Drizzle resequencing backup test passed.\n'
