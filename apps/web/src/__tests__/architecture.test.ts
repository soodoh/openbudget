import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, expect, it } from "vitest";
import {
	BUDGET_MODE_LABELS,
	FORECAST_LAYOUT_LABELS,
	TRANSACTION_HIDDEN_BADGE_LABELS,
	TRANSACTION_HIDE_ACTION_LABELS,
	TRANSACTION_UNHIDE_ACTION_LABELS,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";

const srcRoot = join(import.meta.dirname, "..");
const servicesDir = join(srcRoot, "lib/services");

// Matches `insert(transaction)` and calls to an `insert*` helper that takes the
// `transaction` table as its first or second argument, e.g.
// `insertAll(tx, transaction, rows)`. `transaction\s*[,)]` keeps sibling tables
// such as `transactionTag` and `transactionSplit` out.
const LEDGER_INSERT = /\binsert\w*\(\s*(?:\w+\s*,\s*)?transaction\s*[,)]/g;

function countLedgerInserts(source: string): number {
	return source.match(LEDGER_INSERT)?.length ?? 0;
}

// The same, for `transactionSplit`; `transactionSplitTag` is kept out.
const SPLIT_LINE_INSERT =
	/\binsert\w*\(\s*(?:\w+\s*,\s*)?transactionSplit\s*[,)]/;

// Display-label maps whose values must not be retyped as whole string literals.
const LITERAL_BANNED_LABEL_MAPS = {
	BUDGET_MODE_LABELS,
	FORECAST_LAYOUT_LABELS,
	TRANSACTION_HIDE_ACTION_LABELS,
	TRANSACTION_UNHIDE_ACTION_LABELS,
	TRANSACTION_HIDDEN_BADGE_LABELS,
} as const;

// `"…"`, `'…'`, or a template literal. Templates are tokenized whole, `${}`
// included, so an interpolated template can't misalign the quote pairing for
// the literals after it. The whole literal is compared against the label
// values, so a longer string or an interpolated template never matches.
const STRING_LITERAL =
	/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;

function findHardcodedLabels(source: string): string[] {
	const found: string[] = [];
	for (const [mapName, labels] of Object.entries(LITERAL_BANNED_LABEL_MAPS)) {
		const values = new Set<string>(Object.values(labels));
		for (const match of source.matchAll(STRING_LITERAL)) {
			const text = match[1] ?? match[2] ?? match[3] ?? "";
			if (values.has(text)) found.push(mapName);
		}
	}
	return found;
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const UNCATEGORIZED_TERNARY = (() => {
	const [first, second] = Object.values(UNCATEGORIZED_TRANSACTION_LABELS).map(
		(label) => {
			const text = escapeRegExp(label);
			return `(?:"${text}"|'${text}'|\`${text}\`)`;
		},
	);
	return new RegExp(
		`\\?\\s*${first}\\s*:\\s*${second}|\\?\\s*${second}\\s*:\\s*${first}`,
	);
})();

function hasUncategorizedTernary(source: string): boolean {
	return UNCATEGORIZED_TERNARY.test(source);
}

const EXPORTED_ERROR_CLASS =
	/export\s+(?:abstract\s+)?class\s+(\w*Error)\b(?:\s+extends\s+(\w+))?/g;

// Exported `*Error` classes that do not reach `ServiceError` through their
// `extends` chain, as `{ file, name }`. `ServiceError` itself is the root.
function findErrorsOutsideServiceError(
	sources: Record<string, string>,
): { file: string; name: string }[] {
	const parentOf = new Map<string, string | undefined>();
	const declaredIn = new Map<string, string>();
	for (const [file, source] of Object.entries(sources)) {
		for (const match of source.matchAll(EXPORTED_ERROR_CLASS)) {
			parentOf.set(match[1], match[2]);
			declaredIn.set(match[1], file);
		}
	}
	const reachesServiceError = (name: string, seen = new Set<string>()) => {
		if (name === "ServiceError") return true;
		const parent = parentOf.get(name);
		if (!parent || seen.has(name)) return false;
		return reachesServiceError(parent, seen.add(name));
	};
	return [...parentOf.keys()]
		.filter((name) => !reachesServiceError(name))
		.map((name) => ({ file: declaredIn.get(name) ?? "", name }));
}

// The runtime image has no node_modules or tsconfig, and receives the startup
// sources from `COPY` lines in the root Dockerfile. Follows the static imports
// and re-exports of `scripts/start.ts` (paths are relative to apps/web) and
// describes each one that would be missing from the image.
function findStartupImportProblems(
	dockerfile: string,
	readSource: (path: string) => string | undefined,
): string[] {
	const copied = [
		...dockerfile.matchAll(
			/^COPY --from=builder \/app\/apps\/web\/(\S+?)\/?\s/gm,
		),
	].map((match) => match[1]);
	const transpiler = new Bun.Transpiler({ loader: "ts" });
	const problems: string[] = [];
	const reached = new Set(["scripts/start.ts"]);
	// A Set iterates over entries added while it is being walked.
	for (const file of reached) {
		if (!copied.some((path) => file === path || file.startsWith(`${path}/`))) {
			problems.push(
				`Add to Dockerfile: COPY --from=builder /app/apps/web/${file} ./${file}`,
			);
		}
		const source = readSource(file);
		if (source === undefined || !/\.[cm]?[jt]sx?$/.test(file)) continue;
		// Bun's own scanner: type-only imports and exports are already dropped.
		for (const { kind, path } of transpiler.scanImports(source)) {
			if (kind !== "import-statement" || path.startsWith("node:")) continue;
			if (!path.startsWith(".")) {
				problems.push(
					`${file} imports "${path}": the runtime stage has no node_modules or tsconfig, so only relative and node: imports work`,
				);
				continue;
			}
			const target = posix.join(posix.dirname(file), path);
			const resolved = ["", ".ts", ".tsx", "/index.ts"]
				.map((suffix) => target + suffix)
				.find((candidate) => readSource(candidate) !== undefined);
			if (resolved) reached.add(resolved);
			else problems.push(`${file} imports "${path}", which matches no file`);
		}
	}
	return problems;
}

const budgetRoutesDir = join(srcRoot, "routes/api/budgets");

// GET routes that answer without posting what is due first, relative to
// `$budgetId/`. None of them shows a balance, spending or the Review Queue.
const READS_WITHOUT_CATCH_UP = [
	"$budgetId.ts",
	"accounts/$accountId.snapshots.ts",
	"attachments/$attachmentId.ts",
	"bank-sync/index.ts",
	"bank-sync/pending/index.ts",
	"dashboard/preferences.ts",
	"focused-views/index.ts",
	"imports/mappings.ts",
	"investments/$accountId.holdings.ts",
	"investments/$accountId.transactions.ts",
	"invites/index.ts",
	"market-data.ts",
	"members/index.ts",
	"payees/$payeeId.ts",
	"payees/index.ts",
	"recent-moves.ts",
	"rules/index.ts",
	"rules/matches.ts",
	"saved-reports/index.ts",
	"scheduled-transactions/$scheduleId.link-candidates.ts",
	"starred-accounts.ts",
	"tags/$tagId.ts",
	"tags/index.ts",
	"targets/index.ts",
	"transactions/$transactionId.attachments.ts",
	"transactions/$transactionId.ts",
];

// Component visual specs capture through this helper, relative to `visual/`.
const CAPTURE_HELPER = "capture.ts";

// Captures that can record a wrong baseline which then repeats exactly. Paths
// are relative to apps/web.
function findUnsafeCaptures(sources: Record<string, string>): string[] {
	const found: string[] = [];
	for (const [path, source] of Object.entries(sources)) {
		if (
			path.startsWith("visual/") &&
			path !== `visual/${CAPTURE_HELPER}` &&
			/\.\s*toMatchScreenshot\b/.test(source)
		) {
			found.push(`${path}: capture with captureVisual from visual/capture.ts`);
		}
		if (path.startsWith("e2e/") && /\bfullPage\s*:\s*true\b/.test(source)) {
			found.push(
				`${path}: use expectFullPageScreenshot from e2e/helpers/full-page-capture.ts`,
			);
		}
	}
	return found;
}

// A screenshot taken to look at a component's layout is temporary (TESTING.md):
// nothing asserts on the PNG it writes. Visual specs capture from `visual/`.
function findScreenshotCalls(sources: Record<string, string>): string[] {
	return Object.entries(sources)
		.filter(([, source]) => /\.\s*screenshot\s*\(/.test(source))
		.map(
			([path]) =>
				`${path}: remove the temporary screenshot call (see TESTING.md)`,
		);
}

function fromRecord(sources: Record<string, string>) {
	return (path: string) => sources[path];
}

describe("architecture guardrails", () => {
	it("finds exported service error classes that do not extend ServiceError", () => {
		expect(
			findErrorsOutsideServiceError({
				"a.ts": `export class ServiceError extends Error {}
export class FooError extends ServiceError {}
export class BarError extends FooError {}
export abstract class BazError extends BarError {}`,
			}),
		).toEqual([]);
		expect(
			findErrorsOutsideServiceError({
				"a.ts": `export class ServiceError extends Error {}
export class FooError extends Error {}
export class BarError extends FooError {}
export class PlainError {}
class LocalError extends Error {}`,
			}),
		).toEqual([
			{ file: "a.ts", name: "FooError" },
			{ file: "a.ts", name: "BarError" },
			{ file: "a.ts", name: "PlainError" },
		]);
	});

	it("makes every exported error class in lib/services extend ServiceError", () => {
		const sources: Record<string, string> = {};
		for (const file of readdirSync(servicesDir, { recursive: true })) {
			const path = String(file).replaceAll("\\", "/");
			if (!/\.tsx?$/.test(path)) continue;
			sources[`lib/services/${path}`] = readFileSync(
				join(servicesDir, path),
				"utf8",
			);
		}
		const offenders = findErrorsOutsideServiceError(sources).map(
			({ file, name }) => `${name} (${file})`,
		);
		expect(
			offenders,
			"The /api/v1 dispatcher maps only ServiceError; anything else becomes a 500. Make these classes extend ServiceError:",
		).toEqual([]);
	});

	it("finds hardcoded mode/layout/hide labels as whole string literals", () => {
		expect(findHardcodedLabels(`const a = "Forecast Mode";`)).toEqual([
			"BUDGET_MODE_LABELS",
		]);
		expect(findHardcodedLabels(`const a = 'Flex Layout';`)).toEqual([
			"FORECAST_LAYOUT_LABELS",
		]);
		expect(findHardcodedLabels("const a = `Hide from reports`;")).toEqual([
			"TRANSACTION_HIDE_ACTION_LABELS",
		]);
		expect(findHardcodedLabels(`x = "Show in reports"`)).toEqual([
			"TRANSACTION_UNHIDE_ACTION_LABELS",
		]);
		expect(findHardcodedLabels(`x = "Hidden from budget & reports"`)).toEqual([
			"TRANSACTION_HIDDEN_BADGE_LABELS",
		]);
		// Text inside a longer string or template does not count.
		expect(findHardcodedLabels(`x = "Switch to Forecast Mode now"`)).toEqual(
			[],
		);
		expect(findHardcodedLabels(`x = \`in \${mode} Forecast Mode\``)).toEqual(
			[],
		);
		// A literal after an interpolated template is still found.
		expect(
			findHardcodedLabels(`a = \`x \${y}\`; b = \`Forecast Mode\`;`),
		).toEqual(["BUDGET_MODE_LABELS"]);
	});

	it("finds an uncategorized-label ternary, in either order and across lines", () => {
		expect(
			hasUncategorizedTernary(
				`mode === "forecast" ? "Uncategorized" : "Ready to Assign"`,
			),
		).toBe(true);
		expect(
			hasUncategorizedTernary(
				`mode === "zero_based" ? 'Ready to Assign' : 'Uncategorized'`,
			),
		).toBe(true);
		expect(
			hasUncategorizedTernary(
				`isForecast\n\t? "Uncategorized"\n\t: "Ready to Assign"`,
			),
		).toBe(true);
		expect(
			hasUncategorizedTernary("ok ? `Uncategorized` : `Ready to Assign`"),
		).toBe(true);
		expect(hasUncategorizedTernary(`label = "Ready to Assign"`)).toBe(false);
		expect(
			hasUncategorizedTernary(`ok ? "Uncategorized" : "Something else"`),
		).toBe(false);
		expect(hasUncategorizedTernary(`ok ? "Ready to Assign" : "None"`)).toBe(
			false,
		);
	});

	it("takes mode/layout/hide display labels from lib/contracts/common.ts", () => {
		const offenders: string[] = [];
		for (const file of readdirSync(srcRoot, { recursive: true })) {
			const path = String(file).replaceAll("\\", "/");
			if (!/\.tsx?$/.test(path)) continue;
			if (path.startsWith("__tests__/") || path.includes("/__tests__/")) {
				continue;
			}
			if (/\.test\.tsx?$/.test(path) || path === "lib/contracts/common.ts") {
				continue;
			}
			const source = readFileSync(join(srcRoot, path), "utf8");
			for (const mapName of new Set(findHardcodedLabels(source))) {
				offenders.push(`${path}: use ${mapName} from lib/contracts/common`);
			}
			if (hasUncategorizedTernary(source)) {
				offenders.push(
					`${path}: use UNCATEGORIZED_TRANSACTION_LABELS from lib/contracts/common`,
				);
			}
		}
		expect(
			offenders,
			"Import display labels from lib/contracts/common instead of hardcoding mode/kind ternaries",
		).toEqual([]);
	});

	it("accepts startup imports that the Dockerfile copies, however they are reached", () => {
		expect(
			findStartupImportProblems(
				`COPY --from=builder /app/apps/web/scripts/start.ts ./scripts/start.ts
COPY --from=builder /app/apps/web/src/a.ts ./src/a.ts
COPY --from=builder /app/apps/web/src/lib ./src/lib`,
				fromRecord({
					"scripts/start.ts": `import { existsSync } from "node:fs";
import type { T } from "../src/types";
export type { U } from "../src/types";
import { a } from "../src/a";
console.log(existsSync, a);
await import(new URL("../.output/server/index.mjs", import.meta.url).href);`,
					"src/a.ts": `export * from "./lib/b";`,
					"src/lib/b.ts": `import "./c";`,
					"src/lib/c/index.ts": "",
				}),
			),
		).toEqual([]);
	});

	it("names the COPY line, package or alias that would break the image at startup", () => {
		expect(
			findStartupImportProblems(
				"COPY --from=builder /app/apps/web/scripts/start.ts ./scripts/start.ts",
				fromRecord({
					"scripts/start.ts": `import "../src/config";`,
					"src/config.ts": `import { z } from "zod";
export { key } from "@/lib/key";
export * from "./net/url";
import "./gone";
console.log(z);`,
					"src/net/url.ts": "",
				}),
			),
		).toEqual([
			"Add to Dockerfile: COPY --from=builder /app/apps/web/src/config.ts ./src/config.ts",
			'src/config.ts imports "zod": the runtime stage has no node_modules or tsconfig, so only relative and node: imports work',
			'src/config.ts imports "@/lib/key": the runtime stage has no node_modules or tsconfig, so only relative and node: imports work',
			'src/config.ts imports "./gone", which matches no file',
			"Add to Dockerfile: COPY --from=builder /app/apps/web/src/net/url.ts ./src/net/url.ts",
		]);
	});

	it("copies every file scripts/start.ts imports into the runtime image", () => {
		const webRoot = join(srcRoot, "..");
		expect(
			findStartupImportProblems(
				readFileSync(join(webRoot, "../../Dockerfile"), "utf8"),
				(path) => {
					const file = join(webRoot, path);
					return statSync(file, { throwIfNoEntry: false })?.isFile()
						? readFileSync(file, "utf8")
						: undefined;
				},
			),
			"The image would crash at startup",
		).toEqual([]);
	});

	it("counts ledger transaction inserts, including through insert helpers", () => {
		expect(countLedgerInserts("tx.insert(transaction)")).toBe(1);
		expect(countLedgerInserts("db.insert( transaction )")).toBe(1);
		expect(countLedgerInserts("insertAll(tx, transaction, rows)")).toBe(1);
		expect(
			countLedgerInserts("insertAll(\n\ttx,\n\ttransaction,\n\trows,\n)"),
		).toBe(1);
		expect(countLedgerInserts("insertAll(tx, transactionTag, rows)")).toBe(0);
		expect(countLedgerInserts("tx.insert(transactionSplit)")).toBe(0);
	});

	it("inserts split lines only through split-lines and Migration Import", () => {
		const inserting = (source: string) => SPLIT_LINE_INSERT.test(source);
		expect(inserting("db.insert(transactionSplit)")).toBe(true);
		expect(inserting("insertAll(\n\ttx,\n\ttransactionSplit,\n\trows)")).toBe(
			true,
		);
		expect(inserting("db.insert(transactionSplitTag)")).toBe(false);

		const writers = readdirSync(srcRoot, { recursive: true })
			.map((file) => String(file).replaceAll("\\", "/"))
			.filter((path) => /\.tsx?$/.test(path) && !path.startsWith("__tests__/"))
			.filter((path) => inserting(readFileSync(join(srcRoot, path), "utf8")));
		expect(
			writers.sort(),
			"Write split lines with replaceSplitLines, which keeps their order",
		).toEqual(["lib/migration/commit.ts", "lib/services/split-lines.ts"]);
	});

	it("reads and classifies report lines only through report-lines", () => {
		const calls = (name: string, source: string) =>
			new RegExp(`(?<!function )\\b${name}\\s*\\(`).test(source);
		expect(calls("classify", "return classify(line)")).toBe(true);
		expect(calls("classify", "export function classify(line) {}")).toBe(false);
		expect(calls("classify", 'import { classify } from "./classify";')).toBe(
			false,
		);

		const reportsDir = join(servicesDir, "reports");
		const callers = (name: string) =>
			readdirSync(reportsDir)
				.filter((file) =>
					calls(name, readFileSync(join(reportsDir, file), "utf8")),
				)
				.sort();
		expect(
			callers("loadOnBudgetVisibleNormalLineItems"),
			"Read a report's lines with loadReportLines, which applies its filters",
		).toEqual(["report-lines.ts"]);
		// Cash Flow's exclusions classify transfers that the loader leaves out.
		expect(
			callers("classifyReportLine"),
			"Take a line's role from loadReportLines, which applies its filters",
		).toEqual(["cash-flow-exclusions.ts", "report-lines.ts"]);
	});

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

	it("writes ledger transactions only from known save paths", () => {
		const actual: Record<string, number> = {};
		for (const file of readdirSync(srcRoot, { recursive: true })) {
			const path = String(file);
			if (!/\.tsx?$/.test(path) || path.startsWith("__tests__")) continue;
			const source = readFileSync(join(srcRoot, path), "utf8");
			const inserts = countLedgerInserts(source);
			if (inserts) actual[path] = inserts;
		}

		// Per-save hooks (Payee category learning, Transaction Rules) run only on the
		// paths that opt in. A new path fails here until you decide which hooks it runs,
		// then add it below with that decision.
		expect(
			actual,
			"New transaction save path: decide which per-save hooks it runs",
		).toEqual({
			// Create and edit: Payee learning on every qualifying save. Never
			// Transaction Rules: a manual register save keeps what was typed.
			"lib/services/transaction-service.ts": 1,
			// Posting a scheduled occurrence (auto-post or Enter Now): Payee
			// learning; no autofill and never Transaction Rules.
			"lib/services/scheduled-transaction-service.ts": 1,
			// Loan Account interest: a system Payee on an off-budget account with no
			// Category, so no Payee learning, and never Transaction Rules.
			"lib/services/loan-interest-service.ts": 1,
			// Posted-row ingestion (file import, later Bank Sync): Transaction Rules
			// cascade, then the Payee fallback, on newly ingested rows only (callers
			// skip duplicates, so re-ingests never rerun them). Rows land Needs
			// Review, so no learning.
			"lib/services/posted-row-ingestion.ts": 1,
			// Starting Balance and Reconciliation Balance Adjustment: system rows, no hooks.
			"lib/services/account-service.ts": 1,
			// Fresh Start opening balances: system rows, no hooks.
			"lib/services/budget-service.ts": 1,
			// A transfer's created counterpart (register saves, split transfer
			// lines, Convert to Transfer): the other side of a row whose own path runs
			// its hooks, so no Transaction Rules and no Payee learning (it has no
			// Payee).
			"lib/services/paired-transfer.ts": 1,
			// Migration Import restore: rows are copied as the source holds them
			// into a new Budget, so no Transaction Rules and no Payee learning.
			"lib/migration/commit.ts": 1,
		});
	});

	it("catches up due postings before every in-app read, except the listed ones", () => {
		const readsWithoutCatchUp: string[] = [];
		for (const file of readdirSync(budgetRoutesDir, { recursive: true })) {
			const path = String(file).replaceAll("\\", "/");
			if (!path.startsWith("$budgetId") || !path.endsWith(".ts")) continue;
			const source = readFileSync(join(budgetRoutesDir, path), "utf8");
			if (
				/\bGET\s*[:(]/.test(source) &&
				!source.includes("requireCaughtUpBudget(")
			) {
				readsWithoutCatchUp.push(path.replace(/^\$budgetId\//, ""));
			}
		}
		expect(
			readsWithoutCatchUp.sort(),
			"An in-app GET that shows ledger-derived figures must call requireCaughtUpBudget (lib/caught-up-budget.ts), or it leaves out what is due. Otherwise list it in READS_WITHOUT_CATCH_UP, and remove it from there once it catches up.",
		).toEqual([...READS_WITHOUT_CATCH_UP].sort());
	});

	it("keeps the due-postings catch-up out of /api/v1", () => {
		const apiV1Dir = join(srcRoot, "lib/api-v1");
		const offenders = readdirSync(apiV1Dir, { recursive: true })
			.map((file) => String(file).replaceAll("\\", "/"))
			.filter(
				(path) =>
					/\.tsx?$/.test(path) &&
					/["'/](?:due-postings|caught-up-budget)["']/.test(
						readFileSync(join(apiV1Dir, path), "utf8"),
					),
			);
		expect(
			offenders,
			"Posting what is due writes to the ledger and advances the Budget Revision, which a `read` token must not do (ADR-0008). The server's scheduled tick or the next in-app load posts it.",
		).toEqual([]);
	});

	it("finds visual captures that bypass the shared helpers", () => {
		expect(
			findUnsafeCaptures({
				"visual/capture.ts": `await expect(target).toMatchScreenshot(name);`,
				"visual/components/a.visual.test.tsx": `await expect(root)
	.toMatchScreenshot("a");`,
				"visual/b-harness.tsx": `await expect.element(root).toMatchScreenshot();`,
				"visual/components/c.visual.test.tsx": `await captureVisual(root, "c");`,
				"e2e/visual/d.visual.spec.ts": `toHaveScreenshot(name, { fullPage:true })`,
				"e2e/visual/e.visual.spec.ts": `toHaveScreenshot(name, { fullPage: false })`,
			}),
		).toEqual([
			"visual/components/a.visual.test.tsx: capture with captureVisual from visual/capture.ts",
			"visual/b-harness.tsx: capture with captureVisual from visual/capture.ts",
			"e2e/visual/d.visual.spec.ts: use expectFullPageScreenshot from e2e/helpers/full-page-capture.ts",
		]);
	});

	it("captures visual baselines only through the shared helpers", () => {
		const webRoot = join(srcRoot, "..");
		const sources: Record<string, string> = {};
		for (const root of ["visual", "e2e"]) {
			for (const file of readdirSync(join(webRoot, root), {
				recursive: true,
			})) {
				const path = `${root}/${String(file).replaceAll("\\", "/")}`;
				if (!/\.tsx?$/.test(path)) continue;
				const full = join(webRoot, path);
				// Spec screenshot directories are named after the spec file.
				if (!statSync(full).isFile()) continue;
				sources[path] = readFileSync(full, "utf8");
			}
		}
		expect(
			findUnsafeCaptures(sources),
			"These captures can keep a hover or clipped content in a baseline",
		).toEqual([]);
	});

	it("finds screenshot calls, also when split across lines", () => {
		expect(
			findScreenshotCalls({
				"one-line.test.tsx": `await page.screenshot({ path: "x.png" });`,
				"split-arguments.test.tsx": `await page.screenshot({
	path: "x.png",
});`,
				"split-member.test.tsx": `await page
	.screenshot
	({ path: "x.png" });`,
				"none.test.tsx": `await page.viewport(1280, 800);
await expect(root).toMatchScreenshot("x");`,
			}),
		).toEqual([
			"one-line.test.tsx: remove the temporary screenshot call (see TESTING.md)",
			"split-arguments.test.tsx: remove the temporary screenshot call (see TESTING.md)",
			"split-member.test.tsx: remove the temporary screenshot call (see TESTING.md)",
		]);
	});

	it("commits no screenshot call in component tests", () => {
		const componentsDir = join(srcRoot, "__tests__/components");
		const sources: Record<string, string> = {};
		for (const file of readdirSync(componentsDir, { recursive: true })) {
			const path = String(file).replaceAll("\\", "/");
			const full = join(componentsDir, path);
			// Screenshot directories are named after the test file.
			if (!/\.tsx?$/.test(path) || !statSync(full).isFile()) continue;
			sources[`__tests__/components/${path}`] = readFileSync(full, "utf8");
		}
		expect(
			findScreenshotCalls(sources),
			"Remove the temporary page.screenshot call before committing; see the layout-screenshot paragraph in apps/web/TESTING.md",
		).toEqual([]);
	});
});
