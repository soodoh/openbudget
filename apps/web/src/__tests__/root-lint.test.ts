import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "../../../..");

const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function cleanEnv(): NodeJS.ProcessEnv {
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

const copiedFiles = [
	".gitignore",
	"biome.json",
	"turbo.json",
	"package.json",
	"renovate.json",
	"commitlint.config.ts",
	".changeset/config.json",
	"apps/docs/package.json",
	"apps/mobile/package.json",
	"apps/web/package.json",
] as const;

function createLintWorkspaceFixture() {
	const root = mkdtempSync(join(tmpdir(), "openbudget-root-lint-"));
	tempDirs.push(root);

	const workspaceDir = join(root, "workspace");
	mkdirSync(workspaceDir, { recursive: true });

	for (const relPath of copiedFiles) {
		const dest = join(workspaceDir, relPath);
		mkdirSync(dirname(dest), { recursive: true });
		copyFileSync(join(repoRoot, relPath), dest);
	}

	symlinkSync(
		join(repoRoot, "node_modules"),
		join(workspaceDir, "node_modules"),
		"dir",
	);

	writeFileSync(
		join(workspaceDir, "bun.lock"),
		JSON.stringify({
			lockfileVersion: 1,
			configVersion: 1,
			workspaces: {
				"": { name: "openbudget-monorepo" },
				"apps/docs": { name: "docs" },
				"apps/mobile": { name: "mobile" },
				"apps/web": { name: "web" },
			},
			packages: {},
		}),
	);

	// Seed force-excluded root files with 2-space indentation to verify biome.json exclusions still hold.
	writeFileSync(
		join(workspaceDir, "skills-lock.json"),
		'{\n  "version": 2,\n  "skills": {}\n}\n',
	);
	mkdirSync(join(workspaceDir, ".claude"), { recursive: true });
	writeFileSync(
		join(workspaceDir, ".claude/settings.json"),
		'{\n  "permissions": {}\n}\n',
	);

	mkdirSync(join(workspaceDir, "apps/web/src"), { recursive: true });
	writeFileSync(
		join(workspaceDir, "apps/web/src/sample.ts"),
		"export const ok = 1;\n",
	);

	execFileSync("git", ["init", "-q"], {
		cwd: workspaceDir,
		stdio: ["ignore", "pipe", "pipe"],
	});

	const runScript = (script: "lint" | "lint:fix") =>
		execFileSync(process.execPath, ["run", script], {
			cwd: workspaceDir,
			env: cleanEnv(),
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});

	const expectScriptFailure = (
		script: "lint" | "lint:fix",
		expectedOutput: string,
	) => {
		let combinedOutput = "";
		let threw = false;
		try {
			runScript(script);
		} catch (error) {
			threw = true;
			const execError = error as { stdout?: string; stderr?: string };
			combinedOutput = `${execError.stdout ?? ""}\n${execError.stderr ?? ""}`;
		}
		expect(
			threw,
			`Expected "bun run ${script}" to fail mentioning ${expectedOutput}`,
		).toBe(true);
		expect(combinedOutput).toContain(expectedOutput);
	};

	return { workspaceDir, runScript, expectScriptFailure };
}

describe("root lint configuration", () => {
	it("passes on clean repo files and fails on violations in root JSON, root TS, and non-web workspaces", () => {
		const { workspaceDir, runScript, expectScriptFailure } =
			createLintWorkspaceFixture();

		expect(() => runScript("lint")).not.toThrow();

		const originalTurbo = readFileSync(
			join(workspaceDir, "turbo.json"),
			"utf8",
		);
		writeFileSync(
			join(workspaceDir, "turbo.json"),
			originalTurbo.replaceAll("\t", "  "),
		);
		expectScriptFailure("lint", "turbo.json");
		writeFileSync(join(workspaceDir, "turbo.json"), originalTurbo);
		expect(() => runScript("lint")).not.toThrow();

		const originalCommitlint = readFileSync(
			join(workspaceDir, "commitlint.config.ts"),
			"utf8",
		);
		writeFileSync(
			join(workspaceDir, "commitlint.config.ts"),
			`${originalCommitlint}\nexport const leakedEnv = process.env.CI;\n`,
		);
		expectScriptFailure("lint", "commitlint.config.ts");
		writeFileSync(
			join(workspaceDir, "commitlint.config.ts"),
			originalCommitlint,
		);
		expect(() => runScript("lint")).not.toThrow();

		const originalDocsPkg = readFileSync(
			join(workspaceDir, "apps/docs/package.json"),
			"utf8",
		);
		writeFileSync(
			join(workspaceDir, "apps/docs/package.json"),
			originalDocsPkg.replaceAll("\t", "  "),
		);
		expectScriptFailure("lint", "apps/docs/package.json");
		writeFileSync(
			join(workspaceDir, "apps/docs/package.json"),
			originalDocsPkg,
		);
		expect(() => runScript("lint")).not.toThrow();
	});

	it("fixes formatting violations in root and non-web workspace files via lint:fix", () => {
		const { workspaceDir, runScript, expectScriptFailure } =
			createLintWorkspaceFixture();

		const renovatePath = join(workspaceDir, "renovate.json");
		const mobilePkgPath = join(workspaceDir, "apps/mobile/package.json");
		writeFileSync(
			renovatePath,
			readFileSync(renovatePath, "utf8").replaceAll("\t", "  "),
		);
		writeFileSync(
			mobilePkgPath,
			readFileSync(mobilePkgPath, "utf8").replaceAll("\t", "  "),
		);

		expectScriptFailure("lint", "renovate.json");
		runScript("lint:fix");
		expect(() => runScript("lint")).not.toThrow();
	});

	it("wires CI Lint job to root bun run lint and removes unused turbo lint tasks", () => {
		const turboConfig = JSON.parse(
			readFileSync(join(repoRoot, "turbo.json"), "utf8"),
		) as { tasks?: Record<string, unknown> };
		expect(turboConfig.tasks).toBeDefined();
		expect(turboConfig.tasks).not.toHaveProperty("lint");
		expect(turboConfig.tasks).not.toHaveProperty("lint:fix");

		const ciWorkflow = readFileSync(
			join(repoRoot, ".github/workflows/ci.yml"),
			"utf8",
		);
		const lintJobMatch = ciWorkflow.match(
			/\n {2}lint:\n([\s\S]*?)(?=\n {2}[a-zA-Z0-9_-]+:\n|$)/,
		);
		expect(lintJobMatch).not.toBeNull();
		const lintJobBlock = lintJobMatch?.[1] ?? "";
		const runLintStep = lintJobBlock.match(
			/- name: Run lint\n\s+run:\s+([^\n]+)/,
		);
		expect(runLintStep?.[1]?.trim()).toBe("bun run lint");
	});
});
