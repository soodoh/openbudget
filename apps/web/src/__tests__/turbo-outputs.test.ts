import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "../../../..");
const turboBin = join(repoRoot, "node_modules/.bin/turbo");

const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function cleanTurboEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (!key.startsWith("TURBO_")) {
			env[key] = value;
		}
	}
	env.TURBO_TELEMETRY_DISABLED = "1";
	env.DO_NOT_TRACK = "1";
	env.NO_COLOR = "1";
	return env;
}

function createWorkspaceFixture() {
	const root = mkdtempSync(join(tmpdir(), "openbudget-turbo-outputs-"));
	tempDirs.push(root);

	const workspaceDir = join(root, "workspace");
	const cacheDir = join(root, "cache");
	mkdirSync(workspaceDir, { recursive: true });
	mkdirSync(cacheDir, { recursive: true });

	const rootPkg = JSON.parse(
		readFileSync(join(repoRoot, "package.json"), "utf8"),
	) as { packageManager?: string };

	copyFileSync(join(repoRoot, ".gitignore"), join(workspaceDir, ".gitignore"));
	copyFileSync(join(repoRoot, "turbo.json"), join(workspaceDir, "turbo.json"));
	symlinkSync(
		join(repoRoot, "node_modules"),
		join(workspaceDir, "node_modules"),
		"dir",
	);
	writeFileSync(
		join(workspaceDir, "package.json"),
		JSON.stringify({
			name: "turbo-outputs-fixture",
			private: true,
			packageManager: rootPkg.packageManager ?? "bun@1.4.5",
			workspaces: ["apps/*"],
		}),
	);
	writeFileSync(
		join(workspaceDir, "bun.lock"),
		JSON.stringify({
			lockfileVersion: 1,
			configVersion: 1,
			workspaces: {
				"": { name: "turbo-outputs-fixture" },
				"apps/docs": { name: "docs" },
				"apps/mobile": { name: "mobile" },
				"apps/web": { name: "web" },
			},
			packages: {},
		}),
	);

	for (const pkg of ["docs", "mobile"]) {
		const pkgDir = join(workspaceDir, "apps", pkg);
		mkdirSync(pkgDir, { recursive: true });
		writeFileSync(
			join(pkgDir, "package.json"),
			JSON.stringify({ name: pkg, private: true }),
		);
	}

	const webDir = join(workspaceDir, "apps/web");
	mkdirSync(webDir, { recursive: true });
	const generateRouteTree =
		'const fs = require("node:fs"); fs.mkdirSync("src", { recursive: true }); fs.writeFileSync("src/routeTree.gen.ts", "export const routeTree = {};\\n");';
	const generateBuildOutput = `${generateRouteTree} fs.mkdirSync(".output/server", { recursive: true }); fs.writeFileSync(".output/server/index.mjs", "export {};\\n");`;

	writeFileSync(
		join(webDir, "package.json"),
		JSON.stringify({
			name: "web",
			private: true,
			scripts: {
				build: `bun -e '${generateBuildOutput}'`,
				typecheck: `bun -e '${generateRouteTree}'`,
			},
		}),
	);

	execFileSync("git", ["init", "-q"], {
		cwd: workspaceDir,
		stdio: ["ignore", "pipe", "pipe"],
	});

	const runTurbo = (task: "build" | "typecheck") =>
		execFileSync(
			turboBin,
			["run", task, `--cache-dir=${cacheDir}`, "--cache=local:rw"],
			{
				cwd: workspaceDir,
				env: cleanTurboEnv(),
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			},
		);

	return { webDir, runTurbo };
}

describe("turbo.json task outputs", () => {
	it("restores apps/web/src/routeTree.gen.ts on a typecheck cache hit", () => {
		const { webDir, runTurbo } = createWorkspaceFixture();
		const routeTreePath = join(webDir, "src/routeTree.gen.ts");

		const firstRun = runTurbo("typecheck");
		expect(firstRun).toContain("cache miss");
		expect(existsSync(routeTreePath)).toBe(true);

		rmSync(routeTreePath);
		expect(existsSync(routeTreePath)).toBe(false);

		const cachedRun = runTurbo("typecheck");
		expect(cachedRun).toContain("cache hit");
		expect(existsSync(routeTreePath)).toBe(true);
		expect(readFileSync(routeTreePath, "utf8")).toBe(
			"export const routeTree = {};\n",
		);
	});

	it("restores apps/web/src/routeTree.gen.ts alongside .output/** on a build cache hit", () => {
		const { webDir, runTurbo } = createWorkspaceFixture();
		const routeTreePath = join(webDir, "src/routeTree.gen.ts");
		const outputServerPath = join(webDir, ".output/server/index.mjs");

		const firstRun = runTurbo("build");
		expect(firstRun).toContain("cache miss");
		expect(existsSync(routeTreePath)).toBe(true);
		expect(existsSync(outputServerPath)).toBe(true);

		rmSync(routeTreePath);
		rmSync(join(webDir, ".output"), { recursive: true, force: true });
		expect(existsSync(routeTreePath)).toBe(false);
		expect(existsSync(outputServerPath)).toBe(false);

		const cachedRun = runTurbo("build");
		expect(cachedRun).toContain("cache hit");
		expect(existsSync(outputServerPath)).toBe(true);
		expect(existsSync(routeTreePath)).toBe(true);
		expect(readFileSync(routeTreePath, "utf8")).toBe(
			"export const routeTree = {};\n",
		);
	});
});
