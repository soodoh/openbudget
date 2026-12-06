import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcRoot = join(import.meta.dirname, "..");
const servicesDir = join(srcRoot, "lib/services");

describe("architecture guardrails", () => {
	it("uses canonical contract constants instead of inline enum literals in schema.ts", () => {
		const schemaSource = readFileSync(join(srcRoot, "db/schema.ts"), "utf8");
		const inlineEnums = [...schemaSource.matchAll(/enum:\s*\[/g)];
		expect(
			inlineEnums,
			"Import canonical enum tuples from ../lib/contracts/common instead of hardcoding enum arrays in schema.ts",
		).toHaveLength(0);
	});

	it("centralizes viewer write-role checks through requireWriteRole in services", () => {
		const offenders: string[] = [];
		for (const file of readdirSync(servicesDir)) {
			if (!file.endsWith(".ts") || file === "payee-service.ts") continue;
			const source = readFileSync(join(servicesDir, file), "utf8");
			if (/actorRole\s*[!=]==\s*["']viewer["']/.test(source)) {
				offenders.push(file);
			}
		}
		expect(
			offenders,
			"Use shared requireWriteRole from payee-service.ts instead of inline actorRole viewer checks",
		).toEqual([]);
	});

	it("does not add privileged defaults to BudgetRole parameters in services", () => {
		const actual: Record<string, number> = {};
		for (const file of readdirSync(servicesDir)) {
			if (!file.endsWith(".ts")) continue;
			const source = readFileSync(join(servicesDir, file), "utf8");
			for (const [, , role] of source.matchAll(
				/[(,]\s*\w+\s*:\s*BudgetRole\s*=\s*(["'])(owner|editor)\1/g,
			)) {
				const key = `${file}:${role}`;
				actual[key] = (actual[key] ?? 0) + 1;
			}
		}

		// Legacy editor defaults only. Shrink this list as callers start passing explicit roles.
		expect(actual, "Require callers to pass an explicit BudgetRole").toEqual({
			"account-balance-snapshot-service.ts:editor": 3,
			"account-service.ts:editor": 3,
			"scheduled-transaction-service.ts:editor": 5,
			"tag-service.ts:editor": 4,
			"transaction-service.ts:editor": 4,
		});
	});
});
