/**
 * Generates `src/routeTree.gen.ts` without running a full Vite production build.
 *
 * Mirrors the options `tanstackStart()` passes to `@tanstack/router-generator`,
 * including the `Register` module augmentation footer built by
 * `@tanstack/start-plugin-core` (`src/start-router-plugin/route-tree-footer.ts`,
 * not a public export). Re-check that file when upgrading `@tanstack/react-start`
 * or if `src/start.ts` is added.
 */
import { join, resolve } from "node:path";
import { Generator, getConfig } from "@tanstack/router-generator";

const WEB_ROOT = resolve(import.meta.dirname, "..");

const START_ROUTE_TREE_FOOTER = [
	"import type { getRouter } from './router.tsx'",
	"import type { createStart } from '@tanstack/react-start'",
	"declare module '@tanstack/react-start' {",
	"  interface Register {",
	"    ssr: true",
	"    router: Awaited<ReturnType<typeof getRouter>>",
	"  }",
	"}",
].join("\n");

export async function generateRouteTree(
	root: string = WEB_ROOT,
): Promise<void> {
	const config = getConfig(
		{
			target: "react",
			routesDirectory: "./src/routes",
			generatedRouteTree: "./src/routeTree.gen.ts",
			tmpDir: join(root, ".tanstack", "tmp"),
			routeTreeFileFooter: [START_ROUTE_TREE_FOOTER],
		},
		root,
	);
	const generator = new Generator({ config, root, writeRouteFiles: false });
	await generator.run();
}

if (import.meta.main) {
	await generateRouteTree();
}
