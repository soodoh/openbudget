import { availableParallelism } from "node:os";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Vitest's `#!/usr/bin/env node` shebang runs it under Node for `bunx vitest`,
// `npx vitest` and a direct `vitest`. Tests that use Bun APIs then fail with
// errors that look like broken tests, so refuse to load instead.
if (!process.versions.bun) {
	throw new Error(
		"Run Vitest under Bun: from apps/web, run `bun run test:run [file]` " +
			"(or `bun run test` for watch mode). See apps/web/TESTING.md.",
	);
}

export default defineConfig({
	plugins: [tailwindcss(), react()],
	resolve: { tsconfigPaths: true },
	test: {
		// Several agent worktrees run the suite on one host at once.
		maxWorkers: Math.max(1, Math.min(availableParallelism() - 1, 6)),
		projects: [
			{
				test: {
					name: "unit",
					environment: "node",
					include: ["src/**/*.test.{ts,tsx}"],
					exclude: ["src/__tests__/components/**"],
					setupFiles: ["./src/__tests__/console-guard.ts"],
				},
			},
			{
				optimizeDeps: {
					include: [
						"react",
						"react-dom",
						"react-dom/client",
						"vitest-browser-react",
						"@tanstack/react-query",
						"@tanstack/react-router",
						"@dnd-kit/core",
						"@dnd-kit/sortable",
						"@dnd-kit/utilities",
						"lucide-react",
						"@base-ui/react/avatar",
						"@base-ui/react/button",
						"@base-ui/react/collapsible",
						"@base-ui/react/dialog",
						"@base-ui/react/input",
						"@base-ui/react/menu",
						"@base-ui/react/merge-props",
						"@base-ui/react/popover",
						"@base-ui/react/scroll-area",
						"@base-ui/react/select",
						"@base-ui/react/separator",
						"@base-ui/react/tabs",
						"@base-ui/react/tooltip",
						"@base-ui/react/use-render",
						"better-auth/react",
						"class-variance-authority",
						"clsx",
						"tailwind-merge",
					],
				},
				test: {
					name: "browser",
					api: { port: 0 },
					include: ["src/__tests__/components/**/*.test.{ts,tsx}"],
					setupFiles: [
						"./src/__tests__/browser-setup.ts",
						"./src/__tests__/console-guard.ts",
					],
					browser: {
						enabled: true,
						provider: playwright(),
						headless: true,
						instances: [{ browser: "chromium" }],
					},
				},
			},
		],
	},
});
