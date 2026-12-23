import { availableParallelism } from "node:os";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import {
	VISUAL_CHROMIUM_ARGS,
	VISUAL_CONTEXT_OPTIONS,
	VISUAL_SCREENSHOT_OPTIONS,
	VISUAL_VIEWPORTS,
} from "./visual-browser-options.mjs";

// Visual component tests run under Bun, matching vitest.config.ts.
if (!process.versions.bun) {
	throw new Error(
		"Run Vitest visual tests under Bun via `bash apps/web/scripts/visual-test.sh components`.",
	);
}

export default defineConfig({
	plugins: [tailwindcss(), react()],
	resolve: { tsconfigPaths: true },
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
		name: "visual-components",
		// Several agent worktrees run suites on one host at once.
		maxWorkers: Math.max(1, Math.min(availableParallelism() - 1, 6)),
		api: { port: 0 },
		include: ["visual/**/*.visual.test.{ts,tsx}"],
		attachmentsDir: "./visual-results/components",
		setupFiles: ["./visual/setup.ts", "./src/__tests__/console-guard.ts"],
		browser: {
			enabled: true,
			headless: true,
			screenshotFailures: false,
			viewport: { ...VISUAL_VIEWPORTS.desktop },
			provider: playwright({
				launchOptions: {
					args: [...VISUAL_CHROMIUM_ARGS],
				},
				contextOptions: {
					...VISUAL_CONTEXT_OPTIONS,
				},
			}),
			instances: [{ browser: "chromium" }],
			expect: {
				toMatchScreenshot: {
					screenshotDirectory: "__screenshots__",
					comparatorName: "pixelmatch",
					comparatorOptions: {
						threshold: 0,
						allowedMismatchedPixels: 0,
					},
					screenshotOptions: {
						...VISUAL_SCREENSHOT_OPTIONS,
					},
				},
			},
		},
	},
});
