import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { generateRouteTree } from "../../../scripts/generate-route-tree";

const WEB_SRC_DIR = resolve(import.meta.dirname, "../..");
const START_ENTRY_CANDIDATES = [
	"start.ts",
	"start.tsx",
	"start.mts",
	"start.js",
	"start.jsx",
	"start.mjs",
];

function createTempApp(onTestFinished: (cleanup: () => void) => void): string {
	const root = mkdtempSync(join(tmpdir(), "openbudget-route-tree-"));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, "src", "routes"), { recursive: true });
	writeFileSync(
		join(root, "src", "routes", "__root.tsx"),
		`import { createRootRoute } from "@tanstack/react-router";\nexport const Route = createRootRoute({});\n`,
	);
	return root;
}

describe("generateRouteTree", () => {
	it("writes src/routeTree.gen.ts with discovered routes and the TanStack Start Register footer", async ({
		onTestFinished,
	}) => {
		// Adding src/start.* changes the footer @tanstack/start-plugin-core emits;
		// fail loudly so generate-route-tree.ts is updated in lockstep.
		expect(
			START_ENTRY_CANDIDATES.filter((name) =>
				existsSync(join(WEB_SRC_DIR, name)),
			),
		).toEqual([]);

		const root = createTempApp(onTestFinished);
		writeFileSync(
			join(root, "src", "routes", "login.tsx"),
			`import { createFileRoute } from "@tanstack/react-router";\nexport const Route = createFileRoute("/login")({});\n`,
		);

		await generateRouteTree(root);

		const generated = readFileSync(
			join(root, "src", "routeTree.gen.ts"),
			"utf8",
		);
		expect(generated).toContain(
			"import { Route as LoginRouteImport } from './routes/login'",
		);
		expect(generated).toContain("'/login': typeof LoginRoute");
		expect(generated).toContain(
			[
				"import type { getRouter } from './router.tsx'",
				"import type { createStart } from '@tanstack/react-start'",
				"declare module '@tanstack/react-start' {",
				"  interface Register {",
				"    ssr: true",
				"    router: Awaited<ReturnType<typeof getRouter>>",
				"  }",
				"}",
			].join("\n"),
		);
	});

	it("does not rewrite out-of-date route source files on disk", async ({
		onTestFinished,
	}) => {
		const root = createTempApp(onTestFinished);
		const loginPath = join(root, "src", "routes", "login.tsx");
		const staleSource = `import { createFileRoute } from "@tanstack/react-router";\nexport const Route = createFileRoute("/stale")({});\n`;
		writeFileSync(loginPath, staleSource);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		onTestFinished(() => warn.mockRestore());

		await generateRouteTree(root);

		expect(readFileSync(loginPath, "utf8")).toBe(staleSource);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("does not write route files"),
		);
	});
});
