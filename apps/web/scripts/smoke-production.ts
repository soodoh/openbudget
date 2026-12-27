import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BudgetSummary, GridData } from "../src/lib/contracts/budget";
import { lastDayOfMonth } from "../src/lib/contracts/common";
import type {
	DashboardPreferences,
	DashboardResponse,
} from "../src/lib/contracts/dashboard";
import { BACKUP_FORMAT_VERSION } from "../src/lib/contracts/export";
import type { SavedFocusedView } from "../src/lib/contracts/focused-views";
import type {
	AccountSummary,
	TransactionDto,
	TransactionListResponse,
} from "../src/lib/contracts/ledger";
import type { CreatedPersonalAccessToken } from "../src/lib/contracts/personal-access-tokens";
import type {
	AutoAssignPreview,
	BudgetMemberDto,
	ImportPreviewResponse,
	ScheduledTransactionDto,
	TargetDto,
} from "../src/lib/contracts/planning";
import type { BudgetMoveBatch } from "../src/lib/contracts/recent-moves";
import type { BudgetBackup } from "../src/lib/services/export-service";
import type { PostOccurrenceResult } from "../src/lib/services/scheduled-transaction-service";
import { checkMonarchImport } from "./smoke-monarch-import";

type BudgetDetails = Pick<BudgetSummary, "id" | "name" | "currency">;
type Session = { user: { email: string } };

const month = "2026-11";
// Below Docker's default 10 s stop timeout, above srvx's 5 s graceful timeout.
const SHUTDOWN_TIMEOUT_MS = 8_000;
const hideAmountsPath = "/api/settings/hide-amounts";

const differentiateWithoutColorPath =
	"/api/settings/differentiate-without-color";

/** Backups differ between downloads only in when they were taken. */
function withoutExportedAt(
	backup: BudgetBackup,
): Omit<BudgetBackup, "exportedAt"> {
	const { exportedAt: _exportedAt, ...rest } = backup;
	return rest;
}

// Exercise the built server against a disposable database, never the user's data.
const directory = await mkdtemp(join(tmpdir(), "openbudget-smoke-"));
const listener = Bun.serve({ port: 0, fetch: () => new Response() });
const port = listener.port;
listener.stop(true);
const baseURL = `http://localhost:${port}`;

/** Writes a random read-only secret file, as an operator would. */
async function secretFile(name: string, value: string): Promise<string> {
	const path = join(directory, name);
	await writeFile(path, `${value}\n`, { mode: 0o600 });
	await chmod(path, 0o400);
	return path;
}

// Never let the developer's own instance settings or secrets reach the server.
const INSTANCE_ENV =
	/^(OPENBUDGET_|BETTER_AUTH_|AUTH_SECRET$|DATABASE_URL$|GOOGLE_CLIENT_|GITHUB_CLIENT_|BANK_SYNC_|SYNC_SCHEDULER_|SCHEDULED_TRANSACTION_)/;
// srvx skips graceful shutdown when CI or TEST is set, and the shutdown check
// must run the path an operator's server takes.
const SHUTDOWN_SKIP_ENV = /^(CI|TEST)$/;
const inheritedEnv = Object.fromEntries(
	Object.entries(process.env).filter(
		([name]) => !INSTANCE_ENV.test(name) && !SHUTDOWN_SKIP_ENV.test(name),
	),
);
const server = Bun.spawn(["bun", "scripts/start.ts"], {
	cwd: new URL("..", import.meta.url).pathname,
	env: {
		...inheritedEnv,
		NODE_ENV: "production",
		HOST: "127.0.0.1",
		PORT: String(port),
		OPENBUDGET_ORIGIN: baseURL,
		OPENBUDGET_DATA_DIR: join(directory, "data"),
		OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS: "100",
		OPENBUDGET_BETTER_AUTH_SECRET_FILE: await secretFile(
			"better_auth_secret",
			randomBytes(48).toString("base64url"),
		),
	},
	stdout: "ignore",
	stderr: "inherit",
});

function client() {
	let cookie = "";
	async function request(
		path: string,
		method = "GET",
		body?: unknown,
		status = 200,
	) {
		const response = await fetch(`${baseURL}${path}`, {
			method,
			redirect: "manual",
			headers: {
				"Content-Type": "application/json",
				Origin: baseURL,
				Cookie: cookie,
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		const cookies = response.headers.getSetCookie();
		if (cookies.length) cookie = cookies.map((c) => c.split(";")[0]).join("; ");
		assert.equal(response.status, status, `${method} ${path}`);
		return response;
	}

	async function json<T = unknown>(
		path: string,
		method?: string,
		body?: unknown,
		status?: number,
	): Promise<T> {
		return (await request(path, method, body, status)).json() as Promise<T>;
	}

	async function text(path: string): Promise<string> {
		return (await request(path)).text();
	}

	return Object.assign(json, { request, text });
}

type SmokeClient = ReturnType<typeof client>;

function gridCategory(grid: GridData, id: string) {
	const category = grid.groups
		.flatMap((group) => group.categories)
		.find((item) => item.id === id);
	assert.ok(category, `Expected category ${id} in grid for ${grid.month}`);
	return category;
}

function categoryStructure(grid: GridData) {
	return grid.groups.map(({ name, categories }) => ({
		name,
		categories: categories.map((category) => category.name),
	}));
}

/** Sends a request with only a bearer token: no session cookie. */
async function bearerStatus(path: string, secret: string, method = "GET") {
	const response = await fetch(`${baseURL}${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${secret}`,
			"Content-Type": "application/json",
			Origin: baseURL,
		},
		body:
			method === "POST"
				? JSON.stringify({
						name: "Minted by a token",
						capability: "read_write",
						scopeMode: "all_budgets",
						expiry: "never",
					})
				: undefined,
	});
	return { status: response.status, body: await response.text() };
}

/** Personal Access Tokens: managed by session only, accepted only by /api/v1. */
async function checkPersonalAccessTokens(owner: SmokeClient, email: string) {
	const tokensPath = "/api/settings/personal-access-tokens";
	const { secret, token } = await owner<CreatedPersonalAccessToken>(
		tokensPath,
		"POST",
		{
			name: "Smoke token",
			capability: "read_write",
			scopeMode: "all_budgets",
			expiry: "30d",
		},
		201,
	);
	assert.match(secret, /^ob_pat_/);
	assert.ok(!(await owner.text(tokensPath)).includes(secret));

	const me = await bearerStatus("/api/v1/user", secret);
	assert.equal(me.status, 200, "GET /api/v1/user with a bearer token");
	assert.equal(JSON.parse(me.body).data.email, email);
	// /api/v1 never accepts the session cookie in place of a token.
	await owner("/api/v1/user", "GET", undefined, 401);

	const budgets = await bearerStatus("/api/v1/budgets", secret);
	assert.equal(budgets.status, 200, "GET /api/v1/budgets with a bearer token");
	const listed = JSON.parse(budgets.body).data as Array<{
		currency: string;
		minor_unit_exponent: number;
	}>;
	assert.ok(listed.length > 0, "the token lists its owner's Budgets");
	for (const budget of listed) {
		assert.equal(typeof budget.currency, "string");
		assert.equal(typeof budget.minor_unit_exponent, "number");
	}

	// The OpenAPI document and its explorer are public, and the explorer's
	// bundled Swagger UI files survive the production build.
	const spec = await fetch(`${baseURL}/api/v1/openapi.json`);
	assert.equal(spec.status, 200, "GET /api/v1/openapi.json");
	assert.match((await spec.json()).openapi, /^3\.1\./);
	const docs = await fetch(`${baseURL}/api/v1/docs`);
	assert.equal(docs.status, 200, "GET /api/v1/docs");
	assert.match(await docs.text(), /swagger-ui-bundle\.js/);
	for (const [asset, marker] of [
		["swagger-ui.css", ".swagger-ui"],
		["swagger-ui-bundle.js", "SwaggerUIBundle"],
	]) {
		const file = await fetch(`${baseURL}/api/v1/docs/${asset}`);
		assert.equal(file.status, 200, `GET /api/v1/docs/${asset}`);
		assert.ok((await file.text()).includes(marker), `${asset} is bundled`);
	}
	// With a trailing slash, the page's relative asset URLs still resolve.
	const slashed = await fetch(`${baseURL}/api/v1/docs/`);
	assert.equal(slashed.status, 200, "GET /api/v1/docs/");
	for (const [, ref] of (await slashed.text()).matchAll(
		/(?:src|href)="([^"]+)"/g,
	)) {
		const url = new URL(ref, slashed.url);
		assert.equal(
			(await fetch(url)).status,
			200,
			`${url.pathname} from /api/v1/docs/`,
		);
	}

	for (const [path, method] of [
		[tokensPath, "GET"],
		[tokensPath, "POST"],
		[`${tokensPath}/${token.id}`, "DELETE"],
	] as const) {
		assert.equal(
			(await bearerStatus(path, secret, method)).status,
			401,
			`${method} ${path} refuses bearer auth`,
		);
	}

	await owner(`${tokensPath}/${token.id}`, "DELETE");
	assert.equal((await bearerStatus("/api/v1/user", secret)).status, 401);
	assert.deepEqual(await owner(tokensPath), []);
}

async function checkStandardBudget(
	owner: SmokeClient,
	viewer: SmokeClient,
	viewerEmail: string,
) {
	const freshMonth = "2026-12";
	const budget = await owner<BudgetDetails>(
		"/api/budgets",
		"POST",
		{ name: "Standard Budget", currency: "USD", template: "standard" },
		201,
	);
	const path = `/api/budgets/${budget.id}`;
	const gridPath = `${path}/grid?month=${month}`;
	const getGrid = () => owner<GridData>(gridPath);
	const starterGrid = await getGrid();
	assert.deepEqual(categoryStructure(starterGrid), [
		{
			name: "Bills",
			categories: ["Rent/Mortgage", "Utilities", "Internet", "Phone"],
		},
		{
			name: "Everyday",
			categories: ["Groceries", "Dining Out", "Transportation", "Household"],
		},
		{
			name: "Savings",
			categories: ["Emergency Fund", "Vacation", "Tech/Home"],
		},
	]);
	const everyday = starterGrid.groups.find(({ name }) => name === "Everyday");
	const groceries = everyday?.categories.find(
		({ name }) => name === "Groceries",
	);
	assert.ok(
		everyday && groceries,
		"Standard budget has a Groceries category in Everyday",
	);
	assert.equal(starterGrid.readyToAssign, 0);

	const accountsPath = `${path}/accounts`;
	const transactionsPath = `${path}/transactions`;
	const openingBalance = 50000;
	const checking = await owner<AccountSummary>(
		accountsPath,
		"POST",
		{
			name: "Smoke Checking",
			type: "checking",
			openingBalance,
			openingDate: `${month}-01`,
		},
		201,
	);
	assert.equal(checking.workingBalance, openingBalance);
	assert.equal((await getGrid()).readyToAssign, openingBalance);

	const card = await owner<AccountSummary>(
		accountsPath,
		"POST",
		{
			name: "Smoke Card",
			type: "credit_card",
			onBudget: true,
		},
		201,
	);
	const paymentId = card.linkedCategoryId;
	assert.ok(paymentId, "On-budget credit card has a linked payment category");
	const paymentGroup = (await getGrid()).groups.find(
		({ name }) => name === "Credit Card Payments",
	);
	const paymentCategory = paymentGroup?.categories.find(
		({ id }) => id === paymentId,
	);
	assert.ok(paymentCategory, "Linked category appears in Credit Card Payments");
	assert.equal(paymentCategory.linkedAccountId, card.id);
	assert.equal(paymentCategory.name, card.name);
	assert.equal(paymentCategory.available, 0);

	const assignment = { categoryId: groceries.id, month, amount: 10000 };
	await owner(`${path}/grid/assign`, "PUT", assignment);
	const assignedGrid = await getGrid();
	assert.equal(
		gridCategory(assignedGrid, groceries.id).available,
		assignment.amount,
	);
	assert.equal(assignedGrid.readyToAssign, openingBalance - assignment.amount);

	const purchase = {
		accountId: card.id,
		categoryId: groceries.id,
		date: `${month}-02`,
		amount: -2500,
		payeeName: "Smoke Market",
	};
	await owner(transactionsPath, "POST", purchase, 201);
	const purchaseGrid = await getGrid();
	assert.equal(
		gridCategory(purchaseGrid, groceries.id).activity,
		purchase.amount,
	);
	assert.equal(
		gridCategory(purchaseGrid, groceries.id).available,
		assignment.amount + purchase.amount,
	);
	assert.equal(
		gridCategory(purchaseGrid, paymentId).available,
		-purchase.amount,
	);
	assert.equal(gridCategory(purchaseGrid, paymentId).assigned, 0);

	const payment = await owner<TransactionDto>(
		transactionsPath,
		"POST",
		{
			accountId: checking.id,
			transferAccountId: card.id,
			date: `${month}-03`,
			amount: purchase.amount,
		},
		201,
	);
	assert.ok(
		payment.transferTransactionId,
		"Card payment creates a linked transfer",
	);
	const cardPayment = await owner<TransactionDto>(
		`${transactionsPath}/${payment.transferTransactionId}`,
	);
	assert.equal(cardPayment.accountId, card.id);
	assert.equal(cardPayment.amount, -purchase.amount);
	const paidGrid = await getGrid();
	assert.equal(gridCategory(paidGrid, paymentId).available, 0);
	assert.equal(gridCategory(paidGrid, groceries.id).activity, purchase.amount);
	assert.equal(
		gridCategory(paidGrid, groceries.id).available,
		assignment.amount + purchase.amount,
	);
	assert.equal(paidGrid.readyToAssign, assignedGrid.readyToAssign);

	const goal = { type: "monthly_funding", amount: 15000 } as const;
	const savedTarget = await owner<TargetDto>(
		`${path}/targets/${groceries.id}`,
		"PUT",
		goal,
	);
	assert.equal(savedTarget.categoryId, groceries.id);
	assert.equal(savedTarget.type, goal.type);
	assert.equal(savedTarget.amount, goal.amount);
	const snoozePath = `${path}/targets/${groceries.id}/snooze/${month}`;
	await owner(snoozePath, "PUT");
	const snoozedGrid = await getGrid();
	const snoozedPlan = gridCategory(snoozedGrid, groceries.id).plan;
	assert.equal(snoozedPlan.targetSnoozed, true);
	assert.equal(snoozedPlan.targetProgress?.baseline, goal.amount);
	assert.equal(snoozedPlan.needed, 0);
	const referenceMonthlyIncome = 23000;
	await owner(path, "PATCH", { referenceMonthlyIncome });
	const benchmarkGrid = await getGrid();
	assert.equal(benchmarkGrid.readyToAssign, snoozedGrid.readyToAssign);
	assert.deepEqual(benchmarkGrid.targetsSummary, {
		currentMonthTotal: 15000,
		snoozedCount: 1,
		snoozedSubtotal: 15000,
		nextMonthTotal: 15000,
		referenceMonthlyIncome: 23000,
		incomeDelta: 8000,
	});
	await owner(
		`${path}/targets/${paymentId}/snooze/${month}`,
		"PUT",
		undefined,
		422,
	);
	await owner(snoozePath, "DELETE");
	assert.equal(
		gridCategory(await getGrid(), groceries.id).plan.targetSnoozed,
		false,
	);
	const preview = await owner<AutoAssignPreview>(
		`${path}/auto-assign/preview`,
		"POST",
		{
			month,
			strategy: "underfunded",
			categoryIds: [groceries.id],
		},
	);
	assert.deepEqual(preview.items, [
		{
			categoryId: groceries.id,
			categoryName: groceries.name,
			before: assignment.amount,
			after: goal.amount,
		},
	]);
	assert.equal(preview.totalChange, goal.amount - assignment.amount);
	assert.equal(
		gridCategory(await getGrid(), groceries.id).assigned,
		assignment.amount,
	);
	await owner(`${path}/auto-assign/apply`, "POST", {
		month,
		changes: preview.items,
	});
	assert.equal(
		gridCategory(await getGrid(), groceries.id).assigned,
		goal.amount,
	);

	const schedulesPath = `${path}/scheduled-transactions`;
	const scheduled = {
		accountId: checking.id,
		categoryId: groceries.id,
		frequency: "monthly",
		nextDate: `${month}-10`,
		autoPost: false,
		amount: -1800,
		memo: "Smoke subscription",
	};
	const schedule = await owner<ScheduledTransactionDto>(
		schedulesPath,
		"POST",
		scheduled,
		201,
	);
	assert.equal(schedule.nextDate, scheduled.nextDate);
	const occurrence = await owner<PostOccurrenceResult>(
		`${schedulesPath}/${schedule.id}/post`,
		"POST",
		{ occurrenceDate: schedule.nextDate },
	);
	assert.equal(occurrence.completed, false);
	assert.equal(occurrence.nextDate, `${freshMonth}-10`);
	const posted = await owner<TransactionDto>(
		`${transactionsPath}/${occurrence.transactionId}`,
	);
	assert.equal(posted.accountId, checking.id);
	assert.equal(posted.categoryId, groceries.id);
	assert.equal(posted.date, scheduled.nextDate);
	assert.equal(posted.amount, scheduled.amount);

	const csvImport = {
		accountId: checking.id,
		fileType: "csv",
		contents: [
			"Date,Payee,Amount",
			`${month}-15,Smoke Payroll,125.00`,
			`${month}-16,Smoke Coffee,-4.75`,
		].join("\n"),
	};
	const importPreview = await owner<ImportPreviewResponse>(
		`${path}/imports/preview`,
		"POST",
		csvImport,
	);
	assert.deepEqual(
		importPreview.rows.map(({ status, amount }) => ({ status, amount })),
		[
			{ status: "ready", amount: 12500 },
			{ status: "ready", amount: -475 },
		],
	);
	const commitPath = `${path}/imports/commit`;
	assert.deepEqual(await owner(commitPath, "POST", csvImport), {
		importedCount: 2,
		duplicateCount: 0,
		invalidCount: 0,
	});
	assert.deepEqual(await owner(commitPath, "POST", csvImport), {
		importedCount: 0,
		duplicateCount: 2,
		invalidCount: 0,
	});

	const reportRange = {
		startDate: `${month}-01`,
		endDate: lastDayOfMonth(month),
	};
	const reportQuery = `?${new URLSearchParams(reportRange)}`;
	const reportPaths = {
		spending: `${path}/reports/spending-breakdown${reportQuery}`,
		income: `${path}/reports/income-expense${reportQuery}`,
		netWorth: `${path}/reports/net-worth${reportQuery}`,
	};
	const groceriesSpent = -(purchase.amount + scheduled.amount);
	const expenses = groceriesSpent + 475;
	const net = 12500 - expenses;
	const assets = openingBalance + net;
	assert.deepEqual(
		await owner(reportPaths.spending),
		{
			...reportRange,
			total: expenses,
			items: [
				{
					categoryId: groceries.id,
					categoryName: groceries.name,
					amount: groceriesSpent,
				},
				{ categoryId: null, categoryName: null, amount: 475 },
			],
			positiveInflowCategories: [],
		},
		"Reports spending counts the card purchase once, not its payment",
	);
	const payroll = (
		await owner<{ id: string; name: string }[]>(`${path}/payees`)
	).find(({ name }) => name === "Smoke Payroll");
	assert.ok(payroll, "The import created the Smoke Payroll Payee");
	const oneMonth = (amount: number) => ({ amounts: [amount], total: amount });
	assert.deepEqual(await owner(reportPaths.income), {
		...reportRange,
		rows: [{ month, income: 12500, expenses, net }],
		// The fixed smoke month is in the past.
		completedMonths: 1,
		total: { income: 12500, expenses, net },
		incomeRows: [
			{
				source: "payee",
				id: payroll.id,
				name: payroll.name,
				...oneMonth(12500),
			},
		],
		expenseGroups: [
			{
				groupId: everyday.id,
				groupName: everyday.name,
				...oneMonth(groceriesSpent),
				categories: [
					{
						categoryId: groceries.id,
						categoryName: groceries.name,
						...oneMonth(groceriesSpent),
					},
				],
			},
		],
		uncategorizedExpenses: oneMonth(475),
	});
	assert.deepEqual(await owner(reportPaths.netWorth), {
		...reportRange,
		points: [
			{
				month,
				isToday: false,
				assets,
				liabilities: 0,
				netWorth: assets,
				families: [
					{ family: "cash", assets, liabilities: 0 },
					{ family: "credit_cards", assets: 0, liabilities: 0 },
				],
			},
		],
	});

	const transactionsCsvPath = `${path}/exports?format=csv`;
	const assignmentsCsvPath = `${path}/exports?format=assignments-csv&month=${month}`;
	const csvExport = await owner.request(transactionsCsvPath);
	assert.match(csvExport.headers.get("content-type") ?? "", /^text\/csv\b/i);
	assert.equal(
		csvExport.headers.get("content-disposition"),
		`attachment; filename="transactions-${budget.id}.csv"`,
	);
	const csv = await csvExport.text();
	assert.match(csv, /^Date,Account,Payee,Category,Memo,Outflow,Inflow,/);
	assert.match(csv, /Smoke Checking,Smoke Payroll,,,,125\.00,/);
	const assignmentsCsv = await owner.text(assignmentsCsvPath);
	assert.match(assignmentsCsv, /^Group,Category,Month,Assigned\r\n/);
	const reportTsvPath = `${path}/reports/export?report=income_expense&format=tsv&startDate=${month}-01&endDate=${lastDayOfMonth(month)}`;
	const reportTsv = await owner.text(reportTsvPath);
	assert.match(reportTsv, /^Section\tCategory Group\tName\t/);
	const csvExports = [
		[transactionsCsvPath, csv],
		[assignmentsCsvPath, assignmentsCsv],
		[reportTsvPath, reportTsv],
	] as const;
	const jsonExportPath = `${path}/exports?format=json`;
	const jsonExport = await owner.request(jsonExportPath);
	assert.match(
		jsonExport.headers.get("content-type") ?? "",
		/^application\/json\b/i,
	);
	assert.equal(
		jsonExport.headers.get("content-disposition"),
		`attachment; filename="budget-${budget.id}.json"`,
	);
	const original = (await jsonExport.json()) as BudgetBackup;
	assert.equal(original.formatVersion, BACKUP_FORMAT_VERSION);
	assert.match(original.appVersion, /^\d+\.\d+\.\d+/);
	assert.ok(!Number.isNaN(Date.parse(original.exportedAt)));
	assert.equal(original.budget.id, budget.id);
	assert.ok(!("createdBy" in original.budget));
	assert.equal(original.accounts.length, 2);
	assert.equal(
		original.transactions.filter(({ importId }) => importId !== null).length,
		2,
	);

	for (const [csvPath] of csvExports) {
		await client().request(csvPath, "GET", undefined, 401);
		await viewer.request(csvPath, "GET", undefined, 403);
	}
	const starredPath = `${path}/starred-accounts`;
	await client().request(starredPath, "GET", undefined, 401);
	await viewer.request(starredPath, "GET", undefined, 403);
	await viewer(
		starredPath,
		"PUT",
		{ accountId: checking.id, starred: true },
		403,
	);
	const dashboardPath = `${path}/dashboard`;
	const dashboardPrefsPath = `${dashboardPath}/preferences`;
	const dashboardPrefsResetPath = `${dashboardPrefsPath}/reset`;
	await client().request(dashboardPath, "GET", undefined, 401);
	await client().request(dashboardPrefsPath, "GET", undefined, 401);
	await client().request(
		dashboardPrefsPath,
		"PUT",
		{ defaultLandingTab: "reports" },
		401,
	);
	await client().request(dashboardPrefsResetPath, "POST", undefined, 401);
	await viewer.request(dashboardPath, "GET", undefined, 403);
	await viewer.request(dashboardPrefsPath, "GET", undefined, 403);
	await viewer(
		dashboardPrefsPath,
		"PUT",
		{ defaultLandingTab: "reports" },
		403,
	);
	await viewer.request(dashboardPrefsResetPath, "POST", undefined, 403);
	const membersPath = `${path}/members`;
	const member = await owner<BudgetMemberDto>(
		membersPath,
		"POST",
		{ email: viewerEmail, role: "viewer" },
		201,
	);
	assert.equal(member.email, viewerEmail);
	assert.equal(member.role, "viewer");
	assert.deepEqual(await viewer<GridData>(gridPath), await getGrid());
	const membersBeforeStarring = await owner<BudgetMemberDto[]>(membersPath);

	const tracking = await owner<AccountSummary>(
		accountsPath,
		"POST",
		{ name: "Smoke Brokerage", type: "other_asset", onBudget: false },
		201,
	);
	const checkingStar = { accountId: checking.id, starred: true };
	const trackingStar = { accountId: tracking.id, starred: true };
	await viewer(starredPath, "PUT", { ...checkingStar, starred: "true" }, 400);
	await viewer(starredPath, "PUT", checkingStar);
	await viewer(starredPath, "PUT", trackingStar);
	// The sidebar loads its stars with a new GET after each document reload.
	await viewer.request(`/budgets/${budget.id}`);
	assert.deepEqual(
		(await viewer<string[]>(starredPath)).sort(),
		[checking.id, tracking.id].sort(),
	);
	await owner.request(`/budgets/${budget.id}`);
	assert.deepEqual(await owner(starredPath), []);
	assert.deepEqual(await owner(membersPath), membersBeforeStarring);
	await owner(starredPath, "PUT", checkingStar);
	await viewer(starredPath, "PUT", { ...checkingStar, starred: false });
	assert.deepEqual(await viewer(starredPath), [tracking.id]);
	assert.deepEqual(await owner(starredPath), [checking.id]);
	await owner(`${accountsPath}/${tracking.id}`, "DELETE");
	assert.deepEqual(await viewer(starredPath), []);

	const ownerDefaultPrefs =
		await owner<DashboardPreferences>(dashboardPrefsPath);
	assert.equal(ownerDefaultPrefs.defaultLandingTab, "auto");
	assert.equal(ownerDefaultPrefs.resolvedLandingTab, "budget");
	assert.deepEqual(ownerDefaultPrefs.hiddenWidgetIds, []);
	assert.deepEqual(
		await viewer<DashboardPreferences>(dashboardPrefsPath),
		ownerDefaultPrefs,
	);
	await viewer(
		dashboardPrefsPath,
		"PUT",
		{ defaultLandingTab: "overview" },
		400,
	);
	await viewer(
		dashboardPrefsPath,
		"PUT",
		{ hiddenWidgetIds: ["goals_progress"] },
		422,
	);
	const viewerUpdatedPrefs = await viewer<DashboardPreferences>(
		dashboardPrefsPath,
		"PUT",
		{ defaultLandingTab: "dashboard", hiddenWidgetIds: ["accounts_summary"] },
	);
	assert.equal(viewerUpdatedPrefs.defaultLandingTab, "dashboard");
	assert.equal(viewerUpdatedPrefs.resolvedLandingTab, "dashboard");
	assert.deepEqual(viewerUpdatedPrefs.hiddenWidgetIds, ["accounts_summary"]);
	assert.deepEqual(
		await viewer<DashboardPreferences>(dashboardPrefsPath),
		viewerUpdatedPrefs,
	);
	assert.deepEqual(
		await owner<DashboardPreferences>(dashboardPrefsPath),
		ownerDefaultPrefs,
	);
	const viewerDashboard = await viewer<DashboardResponse>(dashboardPath);
	assert.equal(viewerDashboard.mode, "zero_based");
	assert.ok(viewerDashboard.payloads.budget_snapshot);
	assert.equal("accounts_summary" in viewerDashboard.payloads, false);
	const ownerDashboard = await owner<DashboardResponse>(dashboardPath);
	assert.ok(ownerDashboard.payloads.budget_snapshot);
	assert.ok(ownerDashboard.payloads.accounts_summary);
	assert.ok(ownerDashboard.payloads.net_worth);
	assert.ok(ownerDashboard.payloads.cash_flow);
	assert.ok(ownerDashboard.payloads.upcoming_recurring);
	assert.ok(ownerDashboard.payloads.recent_transactions);
	const ownerUpdatedPrefs = await owner<DashboardPreferences>(
		dashboardPrefsPath,
		"PUT",
		{ defaultLandingTab: "reports" },
	);
	assert.equal(ownerUpdatedPrefs.defaultLandingTab, "reports");
	assert.equal(ownerUpdatedPrefs.resolvedLandingTab, "reports");
	assert.deepEqual(
		await viewer<DashboardPreferences>(dashboardPrefsPath),
		viewerUpdatedPrefs,
	);
	assert.deepEqual(
		await viewer<DashboardPreferences>(dashboardPrefsResetPath, "POST"),
		ownerDefaultPrefs,
	);
	assert.deepEqual(
		await owner<DashboardPreferences>(dashboardPrefsPath),
		ownerUpdatedPrefs,
	);
	assert.deepEqual(
		await owner<DashboardPreferences>(dashboardPrefsResetPath, "POST"),
		ownerDefaultPrefs,
	);

	const viewsPath = `${path}/focused-views`;
	const weekly = { name: "Weekly", categoryIds: [groceries.id] };
	const empty = { name: "Empty view", categoryIds: [] };
	const first = await owner<SavedFocusedView>(viewsPath, "POST", weekly, 201);
	const second = await owner<SavedFocusedView>(viewsPath, "POST", empty, 201);
	await owner(viewsPath, "PUT", { viewIds: [second.id, first.id] });
	await viewer(`${viewsPath}/${first.id}`, "DELETE", undefined, 403);
	assert.deepEqual(await viewer(viewsPath), [
		{ id: second.id, ...empty },
		{ id: first.id, ...weekly },
	]);
	// The backup carries saved Focused Views; nothing else changed since `original`.
	const withViews = await owner<BudgetBackup>(jsonExportPath);
	assert.deepEqual(
		withViews.focusedViews.map(({ id, name, sortOrder }) => ({
			id,
			name,
			sortOrder,
		})),
		[
			{ id: second.id, name: empty.name, sortOrder: 0 },
			{ id: first.id, name: weekly.name, sortOrder: 1 },
		],
	);
	assert.deepEqual(withViews.focusedViewCategories, [
		{ focusedViewId: first.id, categoryId: groceries.id },
	]);
	assert.deepEqual(
		withoutExportedAt({
			...withViews,
			focusedViews: [],
			focusedViewCategories: [],
		}),
		withoutExportedAt(original),
	);
	const originalAccounts = await owner<AccountSummary[]>(accountsPath);
	assert.deepEqual(
		await viewer<AccountSummary[]>(accountsPath),
		originalAccounts,
	);
	for (const reportPath of Object.values(reportPaths)) {
		assert.deepEqual(await viewer(reportPath), await owner(reportPath));
	}
	async function checkPreferenceOnReload(
		client: SmokeClient,
		budgetId: string,
		label: string,
		pressed: boolean,
	) {
		const html = await client.text(`/budgets/${budgetId}`);
		const toggle = html
			.match(/<button[^>]*>/g)
			?.find((button) => button.includes(`aria-label="${label}"`));
		assert.ok(toggle, `Server renders the ${label} toggle`);
		assert.ok(
			toggle.includes(`aria-pressed="${pressed}"`),
			`${label} reloads as ${pressed} for this user`,
		);
	}
	const hideAmountsLabel = "Hide Amounts";
	const differentiateWithoutColorLabel = "Differentiate Without Color";
	await viewer(hideAmountsPath, "PUT", { hideAmounts: "true" }, 400);
	await checkPreferenceOnReload(viewer, budget.id, hideAmountsLabel, false);
	assert.deepEqual(
		await viewer(hideAmountsPath, "PUT", { hideAmounts: true }),
		{ hideAmounts: true },
	);
	await checkPreferenceOnReload(viewer, budget.id, hideAmountsLabel, true);
	await checkPreferenceOnReload(owner, budget.id, hideAmountsLabel, false);
	for (const [csvPath, body] of csvExports) {
		const denied = await viewer.request(csvPath, "GET", undefined, 403);
		assert.equal(denied.headers.get("content-disposition"), null);
		assert.deepEqual(await denied.json(), {
			error: "CSV and JSON exports are disabled while Hide Amounts is on.",
		});
		assert.equal(await owner.text(csvPath), body);
	}
	{
		const denied = await viewer.request(jsonExportPath, "GET", undefined, 403);
		assert.equal(denied.headers.get("content-disposition"), null);
		assert.deepEqual(await denied.json(), {
			error: "CSV and JSON exports are disabled while Hide Amounts is on.",
		});
	}
	assert.deepEqual(
		withoutExportedAt(await owner<BudgetBackup>(jsonExportPath)),
		withoutExportedAt(withViews),
	);
	await viewer(`${path}/grid/assign`, "PUT", assignment, 403);
	await viewer(hideAmountsPath, "PUT", { hideAmounts: false });
	await checkPreferenceOnReload(viewer, budget.id, hideAmountsLabel, false);
	assert.deepEqual(
		withoutExportedAt(await viewer<BudgetBackup>(jsonExportPath)),
		withoutExportedAt(withViews),
	);
	for (const [csvPath, body] of csvExports) {
		assert.equal(await viewer.text(csvPath), body);
	}
	await viewer(
		differentiateWithoutColorPath,
		"PUT",
		{ differentiateWithoutColor: "true" },
		400,
	);
	await checkPreferenceOnReload(
		viewer,
		budget.id,
		differentiateWithoutColorLabel,
		false,
	);
	await viewer(differentiateWithoutColorPath, "PUT", {
		differentiateWithoutColor: true,
	});
	await checkPreferenceOnReload(
		viewer,
		budget.id,
		differentiateWithoutColorLabel,
		true,
	);
	await checkPreferenceOnReload(
		owner,
		budget.id,
		differentiateWithoutColorLabel,
		false,
	);
	await viewer(differentiateWithoutColorPath, "PUT", {
		differentiateWithoutColor: false,
	});
	await checkPreferenceOnReload(
		viewer,
		budget.id,
		differentiateWithoutColorLabel,
		false,
	);
	await viewer(differentiateWithoutColorPath, "PUT", {
		differentiateWithoutColor: true,
	});

	await owner(hideAmountsPath, "PUT", { hideAmounts: true });
	await viewer(`${path}/grid/assign`, "PUT", assignment, 403);
	await viewer(snoozePath, "PUT", undefined, 403);
	await viewer(path, "PATCH", { referenceMonthlyIncome: null }, 403);
	await viewer(transactionsPath, "POST", purchase, 403);
	await viewer(
		membersPath,
		"POST",
		{ email: viewerEmail, role: "editor" },
		403,
	);
	await viewer(`${membersPath}/${member.id}`, "PATCH", { role: "editor" }, 403);
	await viewer(`${membersPath}/${member.id}`, "DELETE", undefined, 403);
	const originalMembers = await owner<BudgetMemberDto[]>(membersPath);
	assert.deepEqual(
		originalMembers.find(({ id }) => id === member.id),
		member,
	);

	const freshName = "Fresh Start Budget";
	const fresh = await owner<BudgetDetails>(
		`${path}/fresh-start`,
		"POST",
		{ name: freshName, month: freshMonth },
		201,
	);
	assert.notEqual(fresh.id, budget.id);
	await checkPreferenceOnReload(owner, fresh.id, hideAmountsLabel, true);
	await checkPreferenceOnReload(
		viewer,
		fresh.id,
		differentiateWithoutColorLabel,
		true,
	);
	await checkPreferenceOnReload(
		owner,
		fresh.id,
		differentiateWithoutColorLabel,
		false,
	);
	const budgets = await owner<BudgetSummary[]>("/api/budgets");
	assert.ok(
		budgets.some(({ id }) => id === budget.id),
		"Original budget remains listed",
	);
	assert.ok(
		budgets.some(
			({ id, name, currency, role }) =>
				id === fresh.id &&
				name === freshName &&
				currency === budget.currency &&
				role === "owner",
		),
		"Fresh Start budget is listed for the owner",
	);
	await owner.request(jsonExportPath, "GET", undefined, 403);
	assert.deepEqual(
		withoutExportedAt(await viewer<BudgetBackup>(jsonExportPath)),
		withoutExportedAt(withViews),
		"Fresh Start leaves the original budget data untouched",
	);
	assert.deepEqual(await owner(membersPath), originalMembers);

	const freshPath = `/api/budgets/${fresh.id}`;
	const freshGrid = await owner<GridData>(
		`${freshPath}/grid?month=${freshMonth}`,
	);
	assert.deepEqual(
		categoryStructure(freshGrid),
		categoryStructure(await getGrid()),
	);
	assert.equal(freshGrid.summary.totalAssigned, 0);
	assert.equal(
		freshGrid.targetsSummary?.referenceMonthlyIncome,
		referenceMonthlyIncome,
	);
	const freshAccounts = await owner<AccountSummary[]>(`${freshPath}/accounts`);
	const accountDetails = ({
		name,
		type,
		onBudget,
		workingBalance,
	}: AccountSummary) => ({ name, type, onBudget, workingBalance });
	assert.deepEqual(
		freshAccounts.map(accountDetails),
		originalAccounts.map(accountDetails),
	);
	const freshCard = freshAccounts.find(({ type }) => type === "credit_card");
	assert.ok(
		freshCard?.linkedCategoryId,
		"Copied card has a linked payment category",
	);
	assert.notEqual(freshCard.id, card.id);
	assert.deepEqual(await owner(`${freshPath}/starred-accounts`), []);
	await owner(
		starredPath,
		"PUT",
		{ accountId: freshCard.id, starred: true },
		404,
	);
	assert.deepEqual(await owner(starredPath), [checking.id]);
	assert.notEqual(freshCard.linkedCategoryId, paymentId);
	assert.equal(
		gridCategory(freshGrid, freshCard.linkedCategoryId).linkedAccountId,
		freshCard.id,
	);
	const { transactions: freshTransactions } =
		await owner<TransactionListResponse>(`${freshPath}/transactions`);
	assert.deepEqual(
		freshTransactions.map(({ entryKind, date, amount }) => ({
			entryKind,
			date,
			amount,
		})),
		[{ entryKind: "opening", date: `${freshMonth}-01`, amount: assets }],
	);

	for (const section of [
		"",
		"/dashboard",
		"/budget",
		"/recurring",
		"/reports",
		"/accounts",
		"/settings",
	]) {
		const pagePath = `/budgets/${budget.id}${section}`;
		const page = await owner.request(pagePath);
		assert.match(
			page.headers.get("content-type") ?? "",
			/^text\/html\b/i,
			pagePath,
		);
		const html = await page.text();
		assert.match(html, /^<!doctype html>/i, pagePath);
		assert.match(
			html,
			/aria-label="Breadcrumb"/,
			`${pagePath} renders the authenticated shell`,
		);
	}
	const legacyReflect = await owner.request(
		`/budgets/${budget.id}/reflect`,
		"GET",
		undefined,
		307,
	);
	assert.equal(
		new URL(legacyReflect.headers.get("location") ?? "", baseURL).pathname,
		`/budgets/${budget.id}/reports`,
		"/reflect redirects to /reports",
	);
}

/** As `docker compose stop` does: SIGTERM, then the server must exit by itself. */
async function checkShutdown() {
	const deadline = setTimeout(
		() => server.kill("SIGKILL"),
		SHUTDOWN_TIMEOUT_MS,
	);
	server.kill("SIGTERM");
	const exitCode = await server.exited;
	clearTimeout(deadline);
	assert.equal(
		exitCode,
		0,
		`Production server did not exit with code 0 within ${SHUTDOWN_TIMEOUT_MS} ms of SIGTERM (exit code ${exitCode}, signal ${server.signalCode})`,
	);
}

try {
	let ready = false;
	for (let attempt = 0; attempt < 100; attempt++) {
		try {
			const response = await fetch(`${baseURL}/login`);
			if (response.ok) {
				assert.match(await response.text(), /Sign in/i);
				ready = true;
				break;
			}
		} catch {
			// The server may not be listening yet.
		}
		if (server.exitCode !== null) throw new Error("Production server exited");
		await Bun.sleep(100);
	}
	assert.ok(ready, "Production server did not become ready");

	for (const probe of ["/health/live", "/health/ready"]) {
		const response = await fetch(`${baseURL}${probe}`);
		assert.equal(response.status, 200, probe);
		assert.equal(response.headers.get("cache-control"), "no-store", probe);
		assert.deepEqual(await response.json(), { status: "ok" }, probe);
	}

	const owner = client();
	await owner("/api/budgets", "GET", undefined, 401);
	await owner(hideAmountsPath, "PUT", { hideAmounts: true }, 401);
	await owner(
		differentiateWithoutColorPath,
		"PUT",
		{ differentiateWithoutColor: true },
		401,
	);
	const email = `smoke-${crypto.randomUUID()}@example.com`;
	const password = crypto.randomUUID();
	await owner("/api/auth/sign-up/email", "POST", {
		name: "Smoke Test",
		email,
		password,
	});
	const session = await owner<Session>("/api/auth/get-session");
	assert.equal(session.user.email, email);
	const budget = await owner<BudgetDetails>(
		"/api/budgets",
		"POST",
		{ name: "Smoke Budget", currency: "USD" },
		201,
	);
	const path = `/api/budgets/${budget.id}`;
	assert.equal((await owner<BudgetSummary[]>("/api/budgets")).length, 1);
	assert.equal((await owner<BudgetDetails>(path)).name, "Smoke Budget");
	assert.equal(
		(await owner<BudgetDetails>(path, "PATCH", { name: "Updated Budget" }))
			.name,
		"Updated Budget",
	);

	const group = await owner<{ id: string }>(
		`${path}/categories/groups`,
		"POST",
		{ name: "Essentials" },
		201,
	);
	const source = await owner<{ id: string }>(
		`${path}/categories`,
		"POST",
		{ groupId: group.id, name: "Groceries" },
		201,
	);
	const target = await owner<{ id: string }>(
		`${path}/categories`,
		"POST",
		{ groupId: group.id, name: "Rent" },
		201,
	);
	await owner(`${path}/grid/assign`, "PUT", {
		categoryId: source.id,
		month,
		amount: 10000,
	});
	await owner(`${path}/grid/move-money`, "POST", {
		fromCategoryId: source.id,
		toCategoryId: target.id,
		month,
		amount: 2500,
	});
	const grid = await owner<GridData>(`${path}/grid?month=${month}`);
	assert.equal(gridCategory(grid, source.id).assigned, 7500);
	assert.equal(gridCategory(grid, target.id).assigned, 2500);
	const [transfer, assignment] = await owner<BudgetMoveBatch[]>(
		`${path}/recent-moves`,
	);
	assert.equal(transfer.kind, "move");
	assert.equal(transfer.month, month);
	assert.equal(transfer.actorNameSnapshot, "Smoke Test");
	assert.equal(transfer.moves.length, 1);
	assert.equal(transfer.moves[0].sourceCategoryId, source.id);
	assert.equal(transfer.moves[0].targetCategoryId, target.id);
	assert.equal(transfer.moves[0].amount, 2500);
	assert.equal(assignment.kind, "assign");
	assert.deepEqual(
		await owner(`${path}/recent-moves?categoryId=${target.id}`),
		[transfer],
	);
	await owner("/api/settings/theme", "PUT", { theme: "dark" });
	assert.equal(
		(await owner<{ theme: string }>("/api/settings/theme")).theme,
		"dark",
	);

	const outsider = client();
	const outsiderEmail = `smoke-${crypto.randomUUID()}@example.com`;
	await outsider("/api/auth/sign-up/email", "POST", {
		name: "Other User",
		email: outsiderEmail,
		password: crypto.randomUUID(),
	});
	await outsider(path, "GET", undefined, 403);
	await outsider(`${path}/recent-moves`, "GET", undefined, 403);
	await outsider(path, "DELETE", undefined, 403);

	const account = await owner<AccountSummary>(
		`${path}/accounts`,
		"POST",
		{ name: "Background Tick Account", type: "cash" },
		201,
	);
	await owner(
		`${path}/scheduled-transactions`,
		"POST",
		{
			accountId: account.id,
			frequency: "once",
			nextDate: "2024-01-01",
			amount: -500,
		},
		201,
	);
	// Account details do not invoke lazy catch-up; only a background tick can post here.
	let balance = 0;
	for (let attempt = 0; attempt < 50 && balance === 0; attempt++) {
		await Bun.sleep(100);
		balance = (await owner<AccountSummary>(`${path}/accounts/${account.id}`))
			.clearedBalance;
	}
	assert.equal(
		balance,
		-500,
		"the background tick posts without a Budget or register load",
	);

	await owner(path, "DELETE");
	assert.equal((await owner<BudgetSummary[]>("/api/budgets")).length, 0);
	await owner("/api/auth/sign-out", "POST", {});
	await owner("/api/budgets", "GET", undefined, 401);
	await owner("/api/auth/sign-in/email", "POST", { email, password });
	assert.equal(
		(await owner<Session>("/api/auth/get-session")).user.email,
		email,
	);

	await checkStandardBudget(owner, outsider, outsiderEmail);
	await checkPersonalAccessTokens(owner, email);
	// A new user, so no earlier setting (such as Hide Amounts) is on.
	const importer = client();
	const importerAccount = {
		email: `smoke-${crypto.randomUUID()}@example.com`,
		password: crypto.randomUUID(),
	};
	await importer("/api/auth/sign-up/email", "POST", {
		...importerAccount,
		name: "Monarch Mover",
	});
	await importer("/api/auth/sign-out", "POST", {});
	await importer("/api/auth/sign-in/email", "POST", importerAccount);
	await checkMonarchImport(importer);
	await checkShutdown();
	console.log(
		"Production smoke passed: SSR, auth, budget CRUD, templates, categories, money movement, credit cards, planning, scheduled auto-posting, CSV imports, the Monarch Migration Import, Reports, exports, settings, Hide Amounts, Differentiate Without Color, Focused Views, Starred Accounts, sharing, access isolation, Fresh Start, Personal Access Tokens, and graceful shutdown.",
	);
} finally {
	// Still running only if an assertion failed. SIGKILL, so a hung server cannot
	// block the check and hide that error.
	server.kill("SIGKILL");
	await server.exited;
	await rm(directory, { recursive: true, force: true });
}
