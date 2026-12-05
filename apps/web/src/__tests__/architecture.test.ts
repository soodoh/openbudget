import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcRoot = join(import.meta.dirname, "..");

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
		const servicesDir = join(srcRoot, "lib/services");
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
});
