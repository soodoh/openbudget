// Preloaded by `[test]` in apps/web/bunfig.toml, which only `bun test` reads.
// Bun's own runner picks up the Vitest files here and fails in ways that look
// like real regressions, so refuse before it runs any of them. The root
// `smoke:container` script runs `bun test` from the repo root, where Bun
// doesn't read this bunfig.toml.
console.error(
	"Run Vitest under Bun: from apps/web, run `bun run test:run [file]` " +
		"(or `bun run test` for watch mode), not `bun test`. " +
		"See apps/web/TESTING.md.",
);
process.exit(1);
