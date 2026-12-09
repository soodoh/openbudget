// Container smoke test: runs the shipped image through the reference `deploy/compose.yaml`
// and checks the operator contract. Needs Docker; run it with `bun run smoke:container`
// from the repository root (set OPENBUDGET_SMOKE_IMAGE to skip the image build).

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
	type CommandResult,
	Deployment,
	type DeploymentOptions,
	ensureSmokeImage,
	generateSecret,
} from "./deployment";

let image = "";
const deployments: Deployment[] = [];

async function deploy(options: Omit<DeploymentOptions, "image"> = {}) {
	const deployment = await Deployment.create({ image, ...options });
	deployments.push(deployment);
	return deployment;
}

beforeAll(async () => {
	image = await ensureSmokeImage();
});

afterEach(async () => {
	for (const deployment of deployments.splice(0)) {
		await deployment.down();
	}
});

function expectNoSecretValues(
	output: string,
	deployment: Deployment,
	extra: string[] = [],
): void {
	for (const value of [...Object.values(deployment.secretValues), ...extra]) {
		expect(output).not.toContain(value);
	}
}

const dataBindMount = (target: string) => (stagePath: string) =>
	[
		"services:",
		"  openbudget:",
		"    volumes:",
		"      - type: bind",
		`        source: ${stagePath}/data`,
		`        target: ${target}`,
	].join("\n");

describe("reference Compose deployment", () => {
	test("serves liveness and readiness as non-root 1000:1000 on a named volume", async () => {
		const deployment = await deploy();
		await deployment.up();

		const live = await deployment.waitForProbe("/health/live");
		expect(live.headers.get("cache-control")).toBe("no-store");
		expect(await live.json()).toEqual({ status: "ok" });

		const ready = await deployment.waitForProbe("/health/ready");
		expect(ready.headers.get("cache-control")).toBe("no-store");
		expect(await ready.json()).toEqual({ status: "ok" });

		// PID 1 is the server itself (exec-form CMD), so its credentials are the runtime's.
		const status = await deployment.exec(["cat", "/proc/1/status"]);
		expect(status).toMatch(/^Uid:\s+1000\s+1000\s+1000\s+1000$/m);
		expect(status).toMatch(/^Gid:\s+1000\s+1000\s+1000\s+1000$/m);

		expect(
			(
				await deployment.exec([
					"stat",
					"-c",
					"%u:%g",
					"/data",
					"/data/sqlite.db",
				])
			).trim(),
		).toBe("1000:1000\n1000:1000");

		const secretMounts = (await deployment.exec(["cat", "/proc/self/mounts"]))
			.split("\n")
			.filter((line) => line.split(" ")[1]?.startsWith("/run/secrets/"));
		expect(secretMounts.map((line) => line.split(" ")[1])).toEqual([
			"/run/secrets/better_auth_secret",
		]);
		for (const line of secretMounts) {
			expect(line.split(" ")[3]?.split(",")).toContain("ro");
		}

		const logs = await deployment.logs();
		expect(logs).toContain("[openbudget] Configuration valid");
		expectNoSecretValues(logs, deployment);
	});
});

describe("fail-closed startup", () => {
	function expectAbortedStartup(
		result: CommandResult,
		deployment: Deployment,
		lines: string[],
		extraSecrets: string[] = [],
	) {
		const output = `${result.stdout}${result.stderr}`;
		expect(result.exitCode).toBe(1);
		expect(output).toContain("[openbudget] Startup aborted (fail-closed)");
		for (const line of lines) {
			expect(output).toContain(line);
		}
		expect(output).not.toContain("Configuration valid");
		expectNoSecretValues(output, deployment, extraSecrets);
	}

	test("refuses to start when the secret file is missing", async () => {
		const deployment = await deploy({
			// The operator forgot to list better_auth_secret under the service's secrets.
			override: () =>
				["services:", "  openbudget:", "    secrets: !reset []"].join("\n"),
		});

		expectAbortedStartup(await deployment.run(), deployment, [
			"- OPENBUDGET_BETTER_AUTH_SECRET_FILE: Secret file is missing or cannot be accessed by the runtime UID/GID.",
		]);
	});

	test("refuses to start when the secret is too short", async () => {
		const deployment = await deploy({
			secrets: {
				better_auth_secret: {
					content: "Sh0rt-s3cret",
					uid: 1000,
					gid: 1000,
					mode: "0400",
				},
			},
		});

		expectAbortedStartup(await deployment.run(), deployment, [
			"- OPENBUDGET_BETTER_AUTH_SECRET_FILE: Secret value is too short (minimum 32 characters required).",
		]);
	});

	test("refuses a raw secret in the environment without printing it", async () => {
		const deployment = await deploy();
		const raw = generateSecret();

		expectAbortedStartup(
			await deployment.run(["--env", `BETTER_AUTH_SECRET=${raw}`]),
			deployment,
			[
				"- BETTER_AUTH_SECRET: Raw secrets in environment variables are forbidden; put the value in a read-only file and point OPENBUDGET_BETTER_AUTH_SECRET_FILE to it instead.",
			],
			[raw],
		);
	});

	test("refuses a data directory that UID 1000 cannot write, without repairing it", async () => {
		// Created by root and never chowned, as a volume from a root-run image is.
		const deployment = await deploy({
			directories: { data: { uid: 0, gid: 0, mode: "0755" } },
			override: dataBindMount("/data"),
		});

		expectAbortedStartup(await deployment.run(), deployment, [
			'- OPENBUDGET_DATA_DIR: Data directory "/data" is not writable by the OpenBudget process (UID 1000).',
			"docker run --rm -v <volume>:/data alpine chown -R 1000:1000 /data",
		]);
		expect(await deployment.inspectStaged("data")).toEqual({
			owner: "0:0:755",
			entries: [],
		});
	});

	test("refuses to start empty while the volume is still mounted at the old path", async () => {
		const deployment = await deploy({
			directories: { data: { uid: 0, gid: 0, mode: "0755" } },
			files: {
				"data/sqlite.db": { content: "", uid: 0, gid: 0, mode: "0644" },
			},
			override: dataBindMount("/app/apps/web/data"),
		});

		expectAbortedStartup(await deployment.run(), deployment, [
			"Found a database from an older image at /app/apps/web/data/sqlite.db",
			"Mount the same volume at /data instead of /app/apps/web/data",
		]);
	});
});
