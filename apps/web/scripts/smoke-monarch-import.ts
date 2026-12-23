import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { BudgetSummary } from "../src/lib/contracts/budget";
import type { AccountSummary } from "../src/lib/contracts/ledger";
import type {
	MigrationCommitResult,
	MigrationNamedFile,
	MigrationPreview,
} from "../src/lib/contracts/migration";
import type { BudgetBackup } from "../src/lib/services/export-service";

/** A signed-in client: sends JSON, asserts the status and returns the body. */
type SignedInClient = <T>(
	path: string,
	method?: string,
	body?: unknown,
	status?: number,
) => Promise<T>;

const CHECKING = "Everyday Checking (...1234)";
const SAVINGS = "Rainy Day Savings (...5678)";
const CARD = "Travel Card (...4321)";

async function fixture(fileName: string): Promise<MigrationNamedFile> {
	const url = new URL(
		`../src/__tests__/fixtures/monarch/${fileName}`,
		import.meta.url,
	);
	return { fileName, contents: await readFile(url, "utf8") };
}

/**
 * What an imported Budget holds, with rows named instead of identified so that
 * two imports can be compared. Lists keep the order the app shows them in.
 */
async function readImport(user: SignedInClient, budgetId: string) {
	const path = `/api/budgets/${budgetId}`;
	const accounts = await user<AccountSummary[]>(`${path}/accounts`);
	const backup = await user<BudgetBackup>(`${path}/exports?format=json`);

	const names = (rows: readonly { id: string; name: string }[]) =>
		new Map(rows.map(({ id, name }) => [id, name]));
	const accountNames = names(backup.accounts);
	const categoryNames = names(backup.categories);
	const payeeNames = names(backup.payees);
	const tagNames = names(backup.tags);
	const byId = new Map(backup.transactions.map((row) => [row.id, row]));
	const name = (map: Map<string, string>, id: string | null) =>
		id === null ? null : (map.get(id) ?? id);
	const sorted = <T>(rows: T[]) =>
		rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

	return {
		accounts: accounts.map((account) => ({
			name: account.name,
			type: account.type,
			cleared: account.clearedBalance,
			working: account.workingBalance,
		})),
		categories: backup.groups.map((group) => ({
			group: group.name,
			kind: group.kind,
			categories: backup.categories
				.filter((category) => category.groupId === group.id)
				.map((category) => category.name),
		})),
		tags: backup.tags.map(({ name, color }) => ({ name, color })),
		transactions: sorted(
			backup.transactions.map((row) => ({
				date: row.date,
				account: name(accountNames, row.accountId),
				amount: row.amount,
				payee: name(payeeNames, row.payeeId),
				category: name(categoryNames, row.categoryId),
				memo: row.memo,
				importId: row.importId,
				entryKind: row.entryKind,
				reviewStatus: row.reviewStatus,
				tags: backup.transactionTags
					.filter((link) => link.transactionId === row.id)
					.map((link) => name(tagNames, link.tagId))
					.sort(),
				transferTo: row.transferTransactionId
					? name(
							accountNames,
							byId.get(row.transferTransactionId)?.accountId ?? null,
						)
					: null,
			})),
		),
		snapshots: sorted(
			backup.accountBalanceSnapshots.map((snapshot) => ({
				account: name(accountNames, snapshot.accountId),
				date: snapshot.date,
				balance: snapshot.balance,
			})),
		),
		planned: sorted(
			backup.forecastPlanEntries.map((entry) => ({
				category: name(categoryNames, entry.categoryId),
				month: entry.month,
				amount: entry.amount,
				entryKind: entry.entryKind,
			})),
		),
	};
}

type ImportedBudget = Awaited<ReturnType<typeof readImport>>;

function checkImport(imported: ImportedBudget) {
	// The latest Balance Snapshot, plus Checking's one later purchase.
	assert.deepEqual(
		Object.fromEntries(
			imported.accounts.map(({ name, type, working }) => [
				name,
				[type, working],
			]),
		),
		{
			[CHECKING]: ["checking", 609_765],
			[SAVINGS]: ["checking", 530_000],
			[CARD]: ["credit_card", -21_530],
		},
	);
	for (const account of imported.accounts)
		assert.equal(account.cleared, account.working, account.name);

	// 15 distinct rows from 12 + 13 listed, plus a Starting Balance per account.
	const { transactions } = imported;
	assert.equal(transactions.length, 18);
	assert.deepEqual(
		transactions
			.filter(({ entryKind }) => entryKind === "opening")
			.map(({ account, date, amount }) => [account, date, amount]),
		[
			[CHECKING, "2026-07-31", 95_050],
			[CARD, "2026-08-18", -62_011],
			[SAVINGS, "2026-08-28", 500_000],
		],
	);

	assert.deepEqual(
		transactions.flatMap(({ date, account, amount, transferTo }) =>
			transferTo === null ? [] : [[date, account, amount, transferTo]],
		),
		[
			["2026-08-25", CHECKING, -50_000, CARD],
			["2026-08-26", CARD, 50_000, CHECKING],
			["2026-08-28", CHECKING, -30_000, SAVINGS],
			["2026-08-28", SAVINGS, 30_000, CHECKING],
		],
	);

	const row = (date: string, amount: number) => {
		const found = transactions.filter(
			(tx) => tx.date === date && tx.amount === amount,
		);
		assert.ok(found.length > 0, `a transaction of ${amount} on ${date}`);
		return found;
	};
	// Two identical purchases: their 18-digit Ids differ only past the precision
	// of a JavaScript number.
	assert.deepEqual(
		row("2026-08-18", -475).map(({ importId }) => importId),
		["monarch:234567890123456701", "monarch:234567890123456702"],
	);
	assert.equal(row("2026-07-31", 320_000)[0].category, "Paychecks");
	const [refund] = row("2026-08-22", 4_250);
	assert.equal(refund.category, "Shopping");
	const [quoted] = row("2026-08-30", -3_820);
	assert.equal(quoted.payee, "Alder, Birch & Co");
	assert.equal(quoted.memo, "Lunch, with the team");
	assert.deepEqual(quoted.tags, ["Reimbursable", "Work"]);
	assert.deepEqual(row("2026-08-19", -8_999)[0].tags, ["Vacation"]);
	// Monarch's Reviewed values aren't imported.
	assert.equal(row("2026-09-01", -6_410)[0].reviewStatus, "reviewed");
	const [oneSided] = row("2026-09-02", -25_000);
	assert.equal(oneSided.transferTo, null);
	assert.equal(oneSided.category, null);

	assert.deepEqual(
		imported.snapshots.map(({ account, date, balance }) => [
			account,
			date,
			balance,
		]),
		[
			[CHECKING, "2026-08-31", 646_410],
			[CHECKING, "2026-09-05", 615_000],
			[SAVINGS, "2026-08-31", 530_000],
			[SAVINGS, "2026-09-05", 530_000],
			[CARD, "2026-08-31", -21_530],
			[CARD, "2026-09-05", -21_530],
		],
	);

	assert.deepEqual(imported.categories, [
		{ group: "Income", kind: "income", categories: ["Paychecks"] },
		{
			group: "Living",
			kind: "expense",
			categories: ["Groceries", "Dining", "Utilities"],
		},
		{ group: "Lifestyle", kind: "expense", categories: ["Shopping"] },
	]);
	// Each Category's latest budgeted month carries forward ("from").
	assert.deepEqual(
		imported.planned.map(({ category, month, amount, entryKind }) => [
			category,
			month,
			amount,
			entryKind,
		]),
		[
			["Dining", "2026-08", 15_000, "month"],
			["Dining", "2026-10", 17_500, "from"],
			["Groceries", "2026-08", 45_000, "month"],
			["Groceries", "2026-09", 45_000, "month"],
			["Groceries", "2026-10", 47_500, "from"],
			["Paychecks", "2026-08", 640_000, "month"],
			["Paychecks", "2026-09", 640_000, "month"],
			["Paychecks", "2026-10", 640_000, "from"],
			["Shopping", "2026-08", 10_000, "month"],
			["Shopping", "2026-09", 8_000, "month"],
			["Utilities", "2026-08", 12_000, "month"],
			["Utilities", "2026-09", 12_000, "month"],
			["Utilities", "2026-10", 12_000, "from"],
		],
	);
}

/**
 * **Migration Import** of a whole Monarch bundle, shaped like its current
 * exports, from preview to commit over HTTP. The files hold invented data.
 */
export async function checkMonarchImport(user: SignedInClient) {
	const older = await fixture("transactions-2026-07-to-08.csv");
	const newer = await fixture("transactions-2026-08-to-09.csv");
	const balanceHistoryFile = await fixture("balance-history.csv");
	const budgetFile = await fixture("budget.csv");
	const bundle = (transactionsFiles: MigrationNamedFile[]) => ({
		source: "monarch" as const,
		bundle: {
			transactionsFiles,
			balanceHistoryFile,
			budgetFile,
			// Monarch only names accounts, so the user says which is a card.
			overrides: {
				accountTypes: {
					[`account:${CARD.toLowerCase()}`]: "credit_card" as const,
				},
			},
		},
	});
	const preview = (input: unknown) =>
		user<MigrationPreview>("/api/budgets/import/preview", "POST", input);
	const commit = async (input: ReturnType<typeof bundle>, name: string) => {
		const created = await user<MigrationCommitResult>(
			"/api/budgets/import",
			"POST",
			{ ...input, name },
			201,
		);
		return readImport(user, created.id);
	};

	const previewed = await preview(bundle([older, newer]));
	assert.deepEqual(previewed.errors, []);
	assert.equal(previewed.canCommit, true);
	assert.equal(previewed.counts?.transactions, 18);
	assert.equal(previewed.counts?.transfers, 2);
	assert.equal(previewed.counts?.balanceSnapshots, 6);
	assert.equal(previewed.counts?.plannedEntries, 13);
	assert.deepEqual(
		previewed.accounts.filter(({ matches }) => !matches),
		[],
	);
	assert.deepEqual(
		previewed.transferPairing?.unpaired.map(({ date, amount }) => [
			date,
			amount,
		]),
		[["2026-09-02", -25_000]],
	);

	const imported = await commit(bundle([older, newer]), "Monarch");
	checkImport(imported);

	assert.deepEqual(
		await preview(bundle([newer, older])),
		previewed,
		"the Preview doesn't depend on the order of the files",
	);
	assert.deepEqual(
		await commit(bundle([newer, older]), "Monarch, other order"),
		imported,
		"the import doesn't depend on the order of the files",
	);

	const budgetIds = async () =>
		(await user<BudgetSummary[]>("/api/budgets")).map(({ id }) => id).sort();
	const before = await budgetIds();
	const noMonths = {
		source: "monarch" as const,
		bundle: {
			transactionsFiles: [older, newer],
			balanceHistoryFile,
			budgetFile: {
				fileName: "planned-and-actual.csv",
				contents:
					"Category Group,Category,Planned,Actual\nLiving,Groceries,450,86.40\n",
			},
		},
	};
	const refusal =
		"planned-and-actual.csv: no monthly Planned columns found. Each one needs a month header, such as 2026-01 or Jan 2026.";
	const refused = await preview(noMonths);
	assert.equal(refused.canCommit, false);
	assert.deepEqual(refused.errors, [refusal]);
	assert.deepEqual(
		await user(
			"/api/budgets/import",
			"POST",
			{ ...noMonths, name: "Refused" },
			422,
		),
		{ error: refusal },
	);
	assert.deepEqual(await budgetIds(), before, "nothing is imported");
}
