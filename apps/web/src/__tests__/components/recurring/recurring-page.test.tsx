import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { renderRecurring } from "@/__tests__/components/recurring/all-recurring-harness";
import { formatMonth } from "@/components/budget/month-navigator";
import {
	addMonths,
	lastDayOfMonth,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import type {
	DetectedRecurringCandidateDto,
	RecurringLinkCandidateDto,
	RecurringMonthDto,
	RecurringOccurrenceDto,
} from "@/lib/contracts/recurring";
import { getTodayInTimezone } from "@/lib/planning/occurrences";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const TIMEZONE = "UTC";

function getCurrentMonth(timezone = TIMEZONE): Month {
	return monthFromDay(getTodayInTimezone(timezone));
}

function occurrence(
	overrides: Partial<RecurringOccurrenceDto>,
): RecurringOccurrenceDto {
	return {
		scheduleId: "schedule",
		dueDate: "2026-03-03",
		scheduleStatus: "active",
		accountName: "Checking",
		transferAccountName: null,
		payeeName: "Apple",
		categoryName: "Subscriptions",
		cannotPost: false,
		needsCategory: false,
		expectedAmount: -299,
		status: "upcoming",
		override: null,
		awaitingConfirmation: false,
		delta: null,
		resolution: null,
		...overrides,
	};
}

function monthOf(month: Month): RecurringMonthDto {
	return {
		month,
		today: `${month}-15`,
		occurrences: [
			occurrence({
				scheduleId: "music",
				dueDate: `${month}-03`,
				status: "paid_as_expected",
				resolution: {
					transactionId: "t1",
					accountId: "checking",
					date: `${month}-04`,
					amount: -299,
					via: "payee",
				},
			}),
			occurrence({
				scheduleId: "power",
				dueDate: `${month}-05`,
				payeeName: "City Power",
				categoryName: "Utilities",
				expectedAmount: -5_500,
				status: "paid_amount_changed",
				delta: -300,
				resolution: {
					transactionId: "t2",
					accountId: "checking",
					date: `${month}-05`,
					amount: -5_800,
					via: "schedule",
				},
			}),
			occurrence({
				scheduleId: "gym",
				dueDate: `${month}-08`,
				payeeName: "Gym",
				expectedAmount: -4_000,
				status: "missed",
			}),
			occurrence({
				scheduleId: "rent",
				dueDate: `${month}-10`,
				payeeName: "Landlord",
				expectedAmount: -150_000,
				status: "upcoming",
				awaitingConfirmation: true,
				resolution: {
					transactionId: "t3",
					accountId: "checking",
					date: `${month}-10`,
					amount: -150_000,
					via: "schedule",
				},
			}),
			occurrence({
				scheduleId: "savings",
				scheduleStatus: "paused",
				dueDate: `${month}-20`,
				payeeName: null,
				categoryName: null,
				transferAccountName: "Savings",
				expectedAmount: -20_000,
				status: "upcoming",
			}),
		],
	};
}

function candidate(
	overrides: Partial<DetectedRecurringCandidateDto>,
): DetectedRecurringCandidateDto {
	return {
		patternKey: '["apple","monthly","-299"]',
		payeeId: "apple",
		payeeName: "Apple",
		frequency: "monthly",
		amount: -299,
		minAmount: -299,
		maxAmount: -299,
		suggestedAutoPost: true,
		accountId: "checking",
		accountName: "Checking",
		categoryId: "subscriptions",
		categoryName: "Subscriptions",
		history: [
			{ transactionId: "a1", date: "2025-12-03", amount: -299 },
			{ transactionId: "a2", date: "2026-01-03", amount: -299 },
			{ transactionId: "a3", date: "2026-02-03", amount: -299 },
			{ transactionId: "a4", date: "2026-03-03", amount: -299 },
		],
		...overrides,
	};
}

/** The worked example's $2.99 Apple stream and a variable utility bill. */
const DETECTED: DetectedRecurringCandidateDto[] = [
	candidate({}),
	candidate({
		patternKey: '["city power","monthly","-*"]',
		payeeId: "power",
		payeeName: "City Power",
		amount: -7_150,
		minAmount: -12_004,
		maxAmount: -4_512,
		suggestedAutoPost: false,
		categoryId: null,
		categoryName: null,
		history: [
			{ transactionId: "p1", date: "2026-01-06", amount: -9_830 },
			{ transactionId: "p2", date: "2026-02-05", amount: -12_004 },
			{ transactionId: "p3", date: "2026-03-05", amount: -4_512 },
		],
	}),
];

/** Renders the Recurring page through the shared harness; returns its requests. */
async function renderPage(
	fetchMonth: (month: Month) => Promise<Response> = async (month) =>
		Response.json(monthOf(month)),
	timezone = TIMEZONE,
	{
		readOnly = true,
		write = async (url) =>
			url.includes("/link-candidates?")
				? Response.json([])
				: Response.json({ nextDate: null, completed: false }),
		fetchDetected = async () => Response.json(DETECTED),
	}: {
		readOnly?: boolean;
		write?: (url: string, init?: RequestInit) => Promise<Response>;
		fetchDetected?: () => Promise<Response>;
	} = {},
) {
	const api = await renderRecurring({
		schedules: [],
		fetchMonth,
		fetchDetected,
		write,
		timezone,
		readOnly,
	});
	return api.requests;
}

function row(scheduleId: string, dueDate: string) {
	return page.getByTestId(`recurring-occurrence-${scheduleId}-${dueDate}`);
}

it("lists the viewed month's occurrences in date order with an icon on every status badge", async () => {
	await renderPage();
	const month = getCurrentMonth();
	const list = page.getByRole("list", { name: "Scheduled occurrences" });

	await expect.element(list).toBeVisible();
	const items = list.getByRole("listitem");
	await expect.poll(() => items.elements().length).toBe(5);
	expect(items.elements().map((item) => item.dataset.testid)).toEqual([
		`recurring-occurrence-music-${month}-03`,
		`recurring-occurrence-power-${month}-05`,
		`recurring-occurrence-gym-${month}-08`,
		`recurring-occurrence-rent-${month}-10`,
		`recurring-occurrence-savings-${month}-20`,
	]);

	const badges = [
		["music", "03", "Paid as expected", "paid-as-expected"],
		["power", "05", "Paid (amount changed)", "paid-amount-changed"],
		["gym", "08", "Missed / Past due", "missed"],
		["rent", "10", "Due / Awaiting confirmation", "awaiting-confirmation"],
		["savings", "20", "Upcoming / Due", "upcoming"],
	] as const;
	for (const [id, day, label, icon] of badges) {
		const badge = row(id, `${month}-${day}`).getByTestId(
			"recurring-status-badge",
		);
		await expect.element(badge).toHaveTextContent(label);
		await expect
			.element(badge.getByTestId("recurring-status-icon"))
			.toHaveAttribute("data-icon", icon);
	}

	await expect
		.element(row("music", `${month}-03`))
		.toMatchTextContent(/Apple.*Checking.*Subscriptions.*-\$2\.99/);
	await expect
		.element(row("power", `${month}-05`))
		.toMatchTextContent(/-\$55\.00.*Changed by -\$3\.00/);
	await expect
		.element(row("savings", `${month}-20`))
		.toMatchTextContent(/Transfer to Savings.*Checking · Paused.*-\$200\.00/);
});

it("navigates between months and requests each viewed month", async () => {
	const requests = await renderPage();
	const month = getCurrentMonth();
	await expect.element(row("music", `${month}-03`)).toBeVisible();

	await page.getByRole("button", { name: "Next month" }).click();
	const next = addMonths(month, 1);
	await expect.element(row("music", `${next}-03`)).toBeVisible();
	await page.getByRole("button", { name: "Previous month" }).click();
	await page.getByRole("button", { name: "Previous month" }).click();
	const previous = addMonths(month, -1);
	await expect.element(row("music", `${previous}-03`)).toBeVisible();

	expect(new Set(requests.mock.calls.map(([url]) => url))).toEqual(
		new Set(
			[month, next, previous].map(
				(m) => `/api/budgets/budget/recurring?month=${m}`,
			),
		),
	);
});

it("masks every amount and delta under Hide Amounts", async () => {
	await renderPage();
	const month = getCurrentMonth();
	const list = page.getByRole("list", { name: "Scheduled occurrences" });
	await expect.element(row("power", `${month}-05`)).toMatchTextContent("$");

	await page.getByRole("button", { name: "Hide Amounts" }).click();

	await expect
		.element(row("power", `${month}-05`))
		.toMatchTextContent(/••••••.*Changed by ••••••/);
	await expect.element(list).not.toMatchTextContent("$");
	await expect.element(list).not.toMatchTextContent(/\d\.\d\d/);
});

it("shows an empty month and a failed load", async () => {
	await renderPage(async (month) =>
		month === getCurrentMonth()
			? Response.json({ month, today: `${month}-01`, occurrences: [] })
			: Response.json({ error: "Budget not found" }, { status: 404 }),
	);

	await expect
		.element(page.getByText("No Scheduled Transactions are due this month."))
		.toBeVisible();
	await page.getByRole("button", { name: "Next month" }).click();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Budget not found");
});

it.each([
	["Pacific/Kiritimati", "2026-04"],
	["Pacific/Pago_Pago", "2026-03"],
])(
	"opens on the current month in the budget's timezone (%s)",
	async (timezone, expected) => {
		vi.useFakeTimers({ toFake: ["Date"] });
		// 8pm UTC on March 31: already April 1 at UTC+14, still March 31 at UTC-11.
		vi.setSystemTime(new Date("2026-03-31T20:00:00Z"));
		const requests = await renderPage(undefined, timezone);

		await expect.element(row("music", `${expected}-03`)).toBeVisible();
		expect(requests.mock.calls.map(([url]) => url)).toEqual([
			`/api/budgets/budget/recurring?month=${expected}`,
		]);
	},
);

function workedExampleMonth(month: Month): RecurringMonthDto {
	return {
		month,
		today: `${month}-15`,
		occurrences: [
			occurrence({
				scheduleId: "bill",
				dueDate: `${month}-03`,
				payeeName: "Phone",
				expectedAmount: -5_500,
				status: "paid_as_expected",
			}),
			occurrence({
				scheduleId: "paycheck",
				dueDate: `${month}-20`,
				payeeName: "Employer",
				expectedAmount: 200_000,
				status: "upcoming",
			}),
			occurrence({
				scheduleId: "savings",
				dueDate: `${month}-08`,
				payeeName: null,
				transferAccountName: "Savings",
				expectedAmount: -50_000,
				status: "missed",
			}),
		].sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
	};
}

function summary() {
	const read = (name: string) => page.getByTestId(`recurring-summary-${name}`);
	return {
		upcoming: read("upcoming"),
		paid: read("paid"),
		missed: read("missed"),
		net: read("net"),
	};
}

function pill(name: string) {
	return page.getByRole("button", { name, exact: true });
}

it("filters the List by type with pills and totals only the filtered occurrences", async () => {
	await renderPage(async (month) => Response.json(workedExampleMonth(month)));
	const month = getCurrentMonth();
	const items = page
		.getByRole("list", { name: "Scheduled occurrences" })
		.getByRole("listitem");
	const totals = summary();

	await expect.element(pill("All")).toHaveAttribute("aria-pressed", "true");
	await expect.poll(() => items.elements().length).toBe(3);
	await expect.element(totals.upcoming).toHaveTextContent("1");
	await expect.element(totals.paid).toHaveTextContent("1");
	await expect.element(totals.missed).toHaveTextContent("1");
	await expect.element(totals.net).toHaveTextContent("+$1,445.00");

	await pill("Income").click();
	await expect.element(pill("Income")).toHaveAttribute("aria-pressed", "true");
	await expect.element(pill("All")).toHaveAttribute("aria-pressed", "false");
	await expect.poll(() => items.elements().length).toBe(1);
	await expect.element(row("paycheck", `${month}-20`)).toBeVisible();
	await expect.element(totals.upcoming).toHaveTextContent("1");
	await expect.element(totals.paid).toHaveTextContent("0");
	await expect.element(totals.missed).toHaveTextContent("0");
	await expect.element(totals.net).toHaveTextContent("+$2,000.00");

	await pill("Bills / Expenses").click();
	await expect.poll(() => items.elements().length).toBe(1);
	await expect.element(row("bill", `${month}-03`)).toBeVisible();
	await expect.element(totals.paid).toHaveTextContent("1");
	await expect.element(totals.upcoming).toHaveTextContent("0");
	await expect.element(totals.net).toHaveTextContent("-$55.00");

	await pill("Transfers").click();
	await expect.poll(() => items.elements().length).toBe(1);
	await expect.element(row("savings", `${month}-08`)).toBeVisible();
	await expect.element(totals.missed).toHaveTextContent("1");
	await expect.element(totals.net).toHaveTextContent("-$500.00");
});

it("counts both Paid states as Paid and Due / Awaiting confirmation as Upcoming", async () => {
	await renderPage();

	const totals = summary();
	await expect.element(totals.paid).toHaveTextContent("2");
	await expect.element(totals.upcoming).toHaveTextContent("2");
	await expect.element(totals.missed).toHaveTextContent("1");
	await expect.element(totals.net).toHaveTextContent("-$1,797.99");

	await pill("Bills / Expenses").click();
	await expect.element(totals.upcoming).toHaveTextContent("1");
	await expect.element(totals.net).toHaveTextContent("-$1,597.99");
});

it("shows an empty state, with zero totals, when no occurrence matches the pill", async () => {
	await renderPage(async (month) =>
		Response.json({
			...workedExampleMonth(month),
			occurrences: workedExampleMonth(month).occurrences.filter(
				(o) => o.scheduleId === "bill",
			),
		}),
	);
	await expect.element(summary().paid).toHaveTextContent("1");

	await pill("Income").click();

	await expect
		.element(
			page.getByText(
				"No Scheduled Transactions of this type are due this month.",
			),
		)
		.toBeVisible();
	await expect.element(summary().paid).toHaveTextContent("0");
	await expect.element(summary().net).toHaveTextContent("$0.00");
});

it("masks the net total but not the counts under Hide Amounts", async () => {
	await renderPage(async (month) => Response.json(workedExampleMonth(month)));
	const totals = summary();
	await expect.element(totals.net).toHaveTextContent("+$1,445.00");

	await page.getByRole("button", { name: "Hide Amounts" }).click();

	await expect.element(totals.net).toHaveTextContent("••••••");
	await expect.element(totals.net).not.toMatchTextContent(/\d|\$|\+/);
	await expect.element(totals.upcoming).toHaveTextContent("1");
	await expect.element(totals.paid).toHaveTextContent("1");
	await expect.element(totals.missed).toHaveTextContent("1");
});

function monthRequests(requests: ReturnType<typeof vi.fn>): number {
	return requests.mock.calls.filter(([url]) =>
		String(url).startsWith("/api/budgets/budget/recurring?"),
	).length;
}

/** The default month plus a skipped, a linked, and a dead-linked occurrence. */
function overriddenMonth(m: Month): RecurringMonthDto {
	return {
		...monthOf(m),
		occurrences: [
			...monthOf(m).occurrences,
			occurrence({
				scheduleId: "gym",
				dueDate: `${m}-22`,
				payeeName: "Gym",
				status: "skipped",
				override: "skipped",
			}),
			occurrence({
				scheduleId: "gym",
				dueDate: `${m}-29`,
				payeeName: "Gym",
				status: "paid_as_expected",
				override: "linked",
				resolution: {
					transactionId: "gym-row",
					accountId: "checking",
					date: `${m}-27`,
					amount: -299,
					via: "link",
				},
			}),
			// Its linked transaction was deleted: it resolves automatically.
			occurrence({
				scheduleId: "phone",
				dueDate: `${m}-25`,
				payeeName: "Phone Co",
				status: "missed",
				override: "linked",
			}),
			// A Paused schedule's Link can't be undone.
			occurrence({
				scheduleId: "savings",
				scheduleStatus: "paused",
				dueDate: `${m}-27`,
				payeeName: "Bank",
				status: "paid_as_expected",
				override: "linked",
				resolution: {
					transactionId: "bank-row",
					accountId: "checking",
					date: `${m}-27`,
					amount: -299,
					via: "link",
				},
			}),
		],
	};
}

function formatDay(month: Month, day: string): string {
	return new Intl.DateTimeFormat("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	}).format(new Date(`${month}-${day}T00:00:00Z`));
}

it("shows Viewers no Enter Now, Skip, Link, Undo skip or Unlink actions", async () => {
	await renderPage(async (m) => Response.json(overriddenMonth(m)));
	const month = getCurrentMonth();
	await expect.element(row("gym", `${month}-22`)).toBeVisible();

	await expect
		.element(
			page
				.getByRole("button", {
					name: /^(Enter Now|Skip|Link|Undo skip|Unlink)/,
				})
				.first(),
		)
		.not.toBeInTheDocument();
});

it("offers Undo skip on a skipped occurrence and Unlink on a linked one, even a dead Link, but never on posted or Paused ones", async () => {
	const month = getCurrentMonth();
	const requests = await renderPage(
		async (m) => Response.json(overriddenMonth(m)),
		TIMEZONE,
		{ readOnly: false },
	);
	const undoSkip = row("gym", `${month}-22`).getByRole("button", {
		name: `Undo skip Gym on ${formatDay(month, "22")}`,
	});
	await expect.element(undoSkip).toBeVisible();
	await expect
		.element(
			row("gym", `${month}-29`).getByRole("button", {
				name: `Unlink Gym on ${formatDay(month, "29")}`,
			}),
		)
		.toBeVisible();
	await expect
		.element(
			row("phone", `${month}-25`).getByRole("button", {
				name: `Unlink Phone Co on ${formatDay(month, "25")}`,
			}),
		)
		.toBeVisible();
	for (const [id, day] of [
		["music", "03"],
		["power", "05"],
		["gym", "08"],
		["rent", "10"],
		["savings", "27"],
	]) {
		await expect
			.element(
				row(id, `${month}-${day}`)
					.getByRole("button", { name: /^(Undo skip|Unlink)/ })
					.first(),
			)
			.not.toBeInTheDocument();
	}
	const before = monthRequests(requests);

	await undoSkip.click();

	await expect.poll(() => monthRequests(requests)).toBeGreaterThan(before);
	const undo = requests.mock.calls.find(([url]) =>
		String(url).endsWith("/undo"),
	);
	expect(undo?.[0]).toBe("/api/budgets/budget/scheduled-transactions/gym/undo");
	expect(undo?.[1]).toMatchObject({ method: "POST" });
	expect(JSON.parse(String(undo?.[1]?.body))).toEqual({
		occurrenceDate: `${month}-22`,
	});
});

it("Unlink sends the linked occurrence's date and shows a failure", async () => {
	const month = getCurrentMonth();
	const requests = await renderPage(
		async (m) => Response.json(overriddenMonth(m)),
		TIMEZONE,
		{
			readOnly: false,
			write: async () =>
				Response.json(
					{ error: "That occurrence is not skipped or linked" },
					{ status: 409 },
				),
		},
	);

	await row("gym", `${month}-29`)
		.getByRole("button", { name: /^Unlink Gym/ })
		.click();

	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("That occurrence is not skipped or linked");
	const undo = requests.mock.calls.find(([url]) =>
		String(url).endsWith("/undo"),
	);
	expect(JSON.parse(String(undo?.[1]?.body))).toEqual({
		occurrenceDate: `${month}-29`,
	});
});

it("lets an Editor Skip any open occurrence, but not a posted one, a Paused schedule's, or a skipped one", async () => {
	const month = getCurrentMonth();
	const requests = await renderPage(
		async (m) =>
			Response.json({
				...monthOf(m),
				occurrences: [
					...monthOf(m).occurrences,
					occurrence({
						scheduleId: "gym",
						dueDate: `${m}-22`,
						payeeName: "Gym",
						status: "skipped",
					}),
				],
			}),
		TIMEZONE,
		{ readOnly: false },
	);
	const date = (day: string) => stripDate(`${month}-${day}`);

	await expect
		.element(row("gym", `${month}-22`).getByTestId("recurring-status-badge"))
		.toHaveTextContent("Skipped");
	await expect
		.element(row("gym", `${month}-22`).getByTestId("recurring-status-icon"))
		.toHaveAttribute("data-icon", "skipped");
	// Paid by Payee match and upcoming: open to Skip. Posted rows, the Paused
	// schedule, and the skipped occurrence: not.
	for (const [id, day] of [
		["music", "03"],
		["gym", "08"],
	]) {
		await expect
			.element(
				row(id, `${month}-${day}`).getByRole("button", { name: /^Skip/ }),
			)
			.toBeVisible();
	}
	for (const [id, day] of [
		["power", "05"],
		["rent", "10"],
		["savings", "20"],
		["gym", "22"],
	]) {
		await expect
			.element(
				row(id, `${month}-${day}`).getByRole("button", { name: /^Skip/ }),
			)
			.not.toBeInTheDocument();
	}
	const before = monthRequests(requests);

	await page.getByRole("button", { name: `Skip Gym on ${date("08")}` }).click();

	await expect.poll(() => monthRequests(requests)).toBeGreaterThan(before);
	const skip = requests.mock.calls.find(([url]) =>
		String(url).endsWith("/skip"),
	);
	expect(skip?.[0]).toBe("/api/budgets/budget/scheduled-transactions/gym/skip");
	expect(skip?.[1]).toMatchObject({ method: "POST" });
	expect(JSON.parse(String(skip?.[1]?.body))).toEqual({
		occurrenceDate: `${month}-08`,
	});
});

it("lets an Editor Enter Now any unresolved occurrence, but not a resolved, skipped, or Paused one", async () => {
	const month = getCurrentMonth();
	const requests = await renderPage(
		async (m) =>
			Response.json({
				...monthOf(m),
				occurrences: [
					...monthOf(m).occurrences,
					occurrence({
						scheduleId: "gym",
						dueDate: `${m}-22`,
						payeeName: "Gym",
						status: "skipped",
					}),
					occurrence({
						scheduleId: "storage",
						dueDate: `${m}-24`,
						payeeName: "Storage",
						cannotPost: true,
					}),
				],
			}),
		TIMEZONE,
		{
			readOnly: false,
			write: async () =>
				Response.json({ transactionId: "new", nextDate: null }),
		},
	);

	await expect
		.element(
			row("gym", `${month}-08`).getByRole("button", { name: /^Enter Now/ }),
		)
		.toBeVisible();
	// Paid (by Payee match or by its own post), awaiting confirmation, on a
	// Paused schedule, skipped, or posting to a closed account: nothing to enter.
	for (const [id, day] of [
		["music", "03"],
		["power", "05"],
		["rent", "10"],
		["savings", "20"],
		["gym", "22"],
		["storage", "24"],
	]) {
		await expect
			.element(
				row(id, `${month}-${day}`).getByRole("button", { name: /^Enter Now/ }),
			)
			.not.toBeInTheDocument();
	}
	const before = monthRequests(requests);

	await row("gym", `${month}-08`)
		.getByRole("button", { name: /^Enter Now Gym on/ })
		.click();

	await expect.poll(() => monthRequests(requests)).toBeGreaterThan(before);
	const post = requests.mock.calls.find(([url]) =>
		String(url).endsWith("/post"),
	);
	expect(post?.[0]).toBe("/api/budgets/budget/scheduled-transactions/gym/post");
	expect(post?.[1]).toMatchObject({ method: "POST" });
	expect(JSON.parse(String(post?.[1]?.body))).toEqual({
		occurrenceDate: `${month}-08`,
	});
});

it("does not offer Enter Now on a linked occurrence with no visible resolution", async () => {
	const month = getCurrentMonth();
	await renderPage(
		async (m) =>
			Response.json({
				...monthOf(m),
				occurrences: [
					occurrence({
						scheduleId: "phone",
						dueDate: `${m}-25`,
						payeeName: "Phone Co",
						status: "missed",
						override: "linked",
						resolution: null,
					}),
				],
			}),
		TIMEZONE,
		{ readOnly: false },
	);

	await expect
		.element(
			row("phone", `${month}-25`).getByRole("button", { name: /^Unlink/ }),
		)
		.toBeVisible();
	await expect
		.element(
			row("phone", `${month}-25`).getByRole("button", { name: /^Enter Now/ }),
		)
		.not.toBeInTheDocument();
});

it("shows the error when Enter Now is rejected", async () => {
	const month = getCurrentMonth();
	await renderPage(undefined, TIMEZONE, {
		readOnly: false,
		write: async () =>
			Response.json(
				{ error: "Scheduled occurrence has already been posted" },
				{ status: 409 },
			),
	});

	await row("gym", `${month}-08`)
		.getByRole("button", { name: /^Enter Now/ })
		.click();

	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Scheduled occurrence has already been posted");
});

it("lets an Editor Link a same-Payee transaction from the candidates", async () => {
	const month = getCurrentMonth();
	const candidates: RecurringLinkCandidateDto[] = [
		{
			transactionId: "gym-row",
			accountId: "checking",
			accountName: "Checking",
			date: `${month}-09`,
			amount: -4_000,
			memo: "March dues",
			cleared: true,
			reviewStatus: "reviewed",
		},
	];
	const requests = await renderPage(undefined, TIMEZONE, {
		readOnly: false,
		write: async (url) =>
			url.includes("/link-candidates?")
				? Response.json(candidates)
				: Response.json({ nextDate: null, completed: false }),
	});
	await expect.element(row("gym", `${month}-08`)).toBeVisible();
	// A transfer has no Payee to link.
	await expect
		.element(
			row("savings", `${month}-20`).getByRole("button", { name: /^Link/ }),
		)
		.not.toBeInTheDocument();

	await row("gym", `${month}-08`)
		.getByRole("button", { name: /^Link a transaction to Gym/ })
		.click();
	const dialog = page.getByRole("dialog");
	await expect.element(dialog).toMatchTextContent(/Choose the Gym transaction/);
	const list = dialog.getByRole("list", { name: "Transactions to link" });
	await expect
		.element(list)
		.toMatchTextContent(/Checking.*March dues.*-\$40\.00/);
	expect(requests).toHaveBeenCalledWith(
		`/api/budgets/budget/scheduled-transactions/gym/link-candidates?occurrenceDate=${month}-08`,
		undefined,
	);
	const before = monthRequests(requests);

	await list.getByRole("button", { name: /^Link the/ }).click();

	await expect.element(dialog).not.toBeInTheDocument();
	const link = requests.mock.calls.find(([url]) =>
		String(url).endsWith("/link"),
	);
	expect(link?.[0]).toBe("/api/budgets/budget/scheduled-transactions/gym/link");
	expect(JSON.parse(String(link?.[1]?.body))).toEqual({
		occurrenceDate: `${month}-08`,
		transactionId: "gym-row",
	});
	await expect.poll(() => monthRequests(requests)).toBeGreaterThan(before);
});

it("keeps the Link dialog open with the error when linking fails", async () => {
	const month = getCurrentMonth();
	await renderPage(undefined, TIMEZONE, {
		readOnly: false,
		write: async (url) =>
			url.includes("/link-candidates?")
				? Response.json([
						{
							transactionId: "gym-row",
							accountId: "checking",
							accountName: "Checking",
							date: `${month}-09`,
							amount: -4_000,
							memo: null,
							cleared: true,
							reviewStatus: "reviewed",
						},
					])
				: Response.json(
						{ error: "That transaction is linked elsewhere" },
						{ status: 409 },
					),
	});

	await row("gym", `${month}-08`)
		.getByRole("button", { name: /^Link a transaction/ })
		.click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: /^Link the/ })
		.click();

	await expect
		.element(page.getByRole("dialog").getByRole("alert"))
		.toHaveTextContent("That transaction is linked elsewhere");
});

function stripDate(day: string): string {
	return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});
}

function viewSwitch(name: "Calendar" | "List") {
	return page.getByRole("button", { name, exact: true });
}

function chip(scheduleId: string, dueDate: string) {
	return page.getByTestId(`recurring-chip-${scheduleId}-${dueDate}`);
}

it("switches to a monthly Calendar with a status chip on each due date and back to the List", async () => {
	await page.viewport(1280, 900);
	await renderPage();
	const month = getCurrentMonth();
	await expect
		.element(viewSwitch("List"))
		.toHaveAttribute("aria-pressed", "true");

	await viewSwitch("Calendar").click();

	await expect
		.element(viewSwitch("Calendar"))
		.toHaveAttribute("aria-pressed", "true");
	await expect
		.element(page.getByRole("list", { name: "Scheduled occurrences" }))
		.not.toBeInTheDocument();
	const calendar = page.getByRole("list", { name: "Calendar" });
	await expect.element(calendar).toBeVisible();
	// One cell per day of the month.
	await expect
		.poll(() => calendar.getByRole("listitem").elements().length)
		.toBe(Number(lastDayOfMonth(month).slice(8)));

	const chips = [
		["music", "03", "Paid as expected", "paid-as-expected"],
		["power", "05", "Paid (amount changed)", "paid-amount-changed"],
		["gym", "08", "Missed / Past due", "missed"],
		["rent", "10", "Due / Awaiting confirmation", "awaiting-confirmation"],
		["savings", "20", "Upcoming / Due", "upcoming"],
	] as const;
	for (const [id, day, label, icon] of chips) {
		const due = `${month}-${day}`;
		const found = page
			.getByTestId(`recurring-day-${due}`)
			.getByTestId(`recurring-chip-${id}-${due}`);
		await expect.element(found).toMatchTextContent(label);
		await expect
			.element(found.getByTestId("recurring-status-icon"))
			.toHaveAttribute("data-icon", icon);
	}
	await expect
		.element(chip("power", `${month}-05`))
		.toMatchTextContent(/City Power.*-\$55\.00/);

	await viewSwitch("List").click();
	await expect
		.element(page.getByRole("list", { name: "Scheduled occurrences" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("list", { name: "Calendar" }))
		.not.toBeInTheDocument();
});

it("keeps the viewed month and the type filter when switching views, and filters the Calendar like the List", async () => {
	await page.viewport(1280, 900);
	await renderPage(async (month) => Response.json(workedExampleMonth(month)));
	const month = getCurrentMonth();
	const next = addMonths(month, 1);
	await page.getByRole("button", { name: "Next month" }).click();
	await expect.element(row("bill", `${next}-03`)).toBeVisible();
	await pill("Income").click();
	await expect.element(row("bill", `${next}-03`)).not.toBeInTheDocument();

	await viewSwitch("Calendar").click();

	await expect.element(chip("paycheck", `${next}-20`)).toBeVisible();
	await expect.element(chip("bill", `${next}-03`)).not.toBeInTheDocument();
	await expect.element(chip("savings", `${next}-08`)).not.toBeInTheDocument();
	await expect.element(pill("Income")).toHaveAttribute("aria-pressed", "true");
	await expect.element(summary().net).toHaveTextContent("+$2,000.00");
	await expect
		.element(page.getByRole("button", { name: `${formatMonth(next)}` }))
		.toBeVisible();

	await pill("Bills / Expenses").click();
	await expect.element(chip("bill", `${next}-03`)).toBeVisible();
	await expect.element(chip("paycheck", `${next}-20`)).not.toBeInTheDocument();
	await expect.element(chip("savings", `${next}-08`)).not.toBeInTheDocument();
	await expect.element(summary().net).toHaveTextContent("-$55.00");

	await pill("Transfers").click();
	await expect.element(chip("savings", `${next}-08`)).toBeVisible();
	await expect.element(chip("paycheck", `${next}-20`)).not.toBeInTheDocument();
	await expect.element(chip("bill", `${next}-03`)).not.toBeInTheDocument();

	await viewSwitch("List").click();
	await expect.element(row("savings", `${next}-08`)).toBeVisible();
	await expect.element(row("paycheck", `${next}-20`)).not.toBeInTheDocument();
	await expect
		.element(pill("Transfers"))
		.toHaveAttribute("aria-pressed", "true");
	await expect
		.element(page.getByRole("button", { name: formatMonth(next) }))
		.toBeVisible();
});

it("places each month's days on the right weekday column", async () => {
	await page.viewport(1280, 900);
	await renderPage(async (month) =>
		Response.json({
			month,
			today: `${month}-15`,
			occurrences: [occurrence({ scheduleId: "a", dueDate: `${month}-01` })],
		}),
	);
	await viewSwitch("Calendar").click();
	// A single month proves nothing when it happens to start on a Sunday
	// (column 0), so step through enough months to cover other weekdays too.
	const columns: number[] = [];
	let month = getCurrentMonth();
	for (let step = 0; step < 8; step++) {
		if (step > 0) {
			await page.getByRole("button", { name: "Next month" }).click();
			month = addMonths(month, 1);
		}
		const first = page.getByTestId(`recurring-day-${month}-01`);
		await expect.element(first).toBeVisible();
		const weekday = new Date(`${month}-01T00:00:00Z`).getUTCDay();
		const grid = page.getByRole("list", { name: "Calendar" }).element();
		const cell = first.element().getBoundingClientRect();
		const gridBox = grid.getBoundingClientRect();
		const column = Math.round(((cell.left - gridBox.left) / gridBox.width) * 7);
		expect(column, `column of ${month}-01`).toBe(weekday);
		columns.push(column);
	}
	expect(columns.some((column) => column !== 0)).toBe(true);
});

it("collapses to a month strip and lists the selected day's occurrences on a narrow screen", async () => {
	await page.viewport(390, 844);
	await renderPage(async (month) => Response.json(workedExampleMonth(month)));
	const month = getCurrentMonth();
	await viewSwitch("Calendar").click();

	await expect
		.element(page.getByRole("list", { name: "Month strip" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("list", { name: "Calendar" }))
		.not.toBeInTheDocument();
	// Opens on the response's today (the 15th), where nothing is due.
	await expect
		.element(page.getByTestId(`recurring-strip-day-${month}-15`))
		.toHaveAttribute("aria-pressed", "true");
	await expect.element(page.getByText(/^Nothing is due on/)).toBeVisible();

	await page.getByTestId(`recurring-strip-day-${month}-20`).click();
	const agenda = page.getByRole("list", { name: /^Agenda for / });
	await expect
		.element(agenda.getByTestId(`recurring-occurrence-paycheck-${month}-20`))
		.toMatchTextContent(/Employer.*Upcoming \/ Due.*\$2,000\.00/);
	await expect.element(row("bill", `${month}-03`)).not.toBeInTheDocument();

	await page.getByTestId(`recurring-strip-day-${month}-03`).click();
	await expect
		.element(agenda.getByTestId(`recurring-occurrence-bill-${month}-03`))
		.toMatchTextContent(/Phone.*Paid as expected/);
	await expect.element(row("paycheck", `${month}-20`)).not.toBeInTheDocument();

	// The type filter narrows the strip and the agenda too.
	await pill("Income").click();
	await expect
		.element(page.getByTestId(`recurring-strip-day-${month}-03`))
		.toHaveAttribute("aria-label", `${stripDate(`${month}-03`)}, 0 due`);
	await expect
		.element(page.getByTestId(`recurring-strip-day-${month}-20`))
		.toHaveAttribute("aria-label", `${stripDate(`${month}-20`)}, 1 due`);
	await expect.element(page.getByText(/^Nothing is due on/)).toBeVisible();
});

it("masks chip amounts and agenda amounts under Hide Amounts", async () => {
	await page.viewport(1280, 900);
	await renderPage();
	const month = getCurrentMonth();
	await viewSwitch("Calendar").click();
	await expect
		.element(chip("power", `${month}-05`))
		.toMatchTextContent(/\$55\.00.*Changed by -\$3\.00/);

	await page.getByRole("button", { name: "Hide Amounts" }).click();

	const calendar = page.getByRole("list", { name: "Calendar" });
	await expect
		.element(chip("power", `${month}-05`))
		.toMatchTextContent(/City Power.*••••••.*Changed by ••••••/);
	await expect.element(calendar).not.toMatchTextContent("$");
	await expect.element(calendar).not.toMatchTextContent(/\d\.\d\d/);

	await page.viewport(390, 844);
	await page.getByTestId(`recurring-strip-day-${month}-05`).click();
	const agenda = page.getByRole("list", { name: /^Agenda for / });
	await expect.element(agenda).toMatchTextContent(/••••••.*Changed by ••••••/);
	await expect.element(agenda).not.toMatchTextContent("$");
});

it("lets an Editor Skip an occurrence from the mobile day agenda, but not a posted one", async () => {
	await page.viewport(390, 844);
	const month = getCurrentMonth();
	const requests = await renderPage(undefined, TIMEZONE, { readOnly: false });
	await viewSwitch("Calendar").click();

	await page.getByTestId(`recurring-strip-day-${month}-08`).click();
	await page
		.getByRole("button", {
			name: `Skip Gym on ${stripDate(`${month}-08`)}`,
		})
		.click();

	await expect
		.poll(() =>
			requests.mock.calls.some(([url]) => String(url).endsWith("/gym/skip")),
		)
		.toBe(true);
	// A posted occurrence cannot be skipped, even from the agenda.
	await page.getByTestId(`recurring-strip-day-${month}-05`).click();
	await expect
		.element(page.getByRole("button", { name: /^Skip/ }))
		.not.toBeInTheDocument();
});

it("shows Viewers no Skip, Link, Pause, Resume or End actions in the mobile day agenda", async () => {
	await page.viewport(390, 844);
	const month = getCurrentMonth();
	await renderPage(async (m) => Response.json(workedExampleMonth(m)));
	await viewSwitch("Calendar").click();

	await page.getByTestId(`recurring-strip-day-${month}-20`).click();

	const agenda = page.getByRole("list", { name: /^Agenda for / });
	await expect
		.element(agenda.getByTestId(`recurring-occurrence-paycheck-${month}-20`))
		.toBeVisible();
	await expect
		.element(
			page.getByRole("button", { name: /^(Skip|Link|Pause|Resume|End)/ }),
		)
		.not.toBeInTheDocument();
});

it("scrolls the month strip only when the selected day changes, not on a re-render", async () => {
	await page.viewport(390, 844);
	const month = getCurrentMonth();
	const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
	try {
		await renderPage(undefined, TIMEZONE, {
			readOnly: false,
		});
		await viewSwitch("Calendar").click();
		await page.getByTestId(`recurring-strip-day-${month}-08`).click();
		await expect
			.element(page.getByTestId(`recurring-strip-day-${month}-08`))
			.toHaveAttribute("aria-pressed", "true");
		await expect.poll(() => scroll.mock.calls.length).toBeGreaterThan(0);
		const initial = scroll.mock.calls.length;

		// Opening the Link dialog re-renders the page without changing the
		// selected day.
		await page
			.getByRole("button", { name: /^Link a transaction/ })
			.first()
			.click();
		await expect.element(page.getByRole("dialog")).toBeVisible();
		expect(scroll.mock.calls.length).toBe(initial);
		await page.getByRole("button", { name: "Close" }).click();

		await page.getByTestId(`recurring-strip-day-${month}-20`).click();
		await expect.poll(() => scroll.mock.calls.length).toBe(initial + 1);
	} finally {
		scroll.mockRestore();
	}
});

it("falls back to a valid day on the month strip after changing month", async () => {
	await page.viewport(390, 844);
	const month = getCurrentMonth();
	const next = addMonths(month, 1);
	// Today stays in the first month, so the next month has no "today" to open on.
	await renderPage(async (m) =>
		Response.json({ ...workedExampleMonth(m), today: `${month}-15` }),
	);
	await viewSwitch("Calendar").click();
	// Fetch both months, then come back, so the next switch is served from the
	// cache. An uncached month shows "Loading…", which unmounts the strip and
	// drops the picked day before the strip could see a stale one.
	await page.getByRole("button", { name: "Next month" }).click();
	await expect
		.element(page.getByTestId(`recurring-strip-day-${next}-03`))
		.toBeVisible();
	await page.getByRole("button", { name: "Previous month" }).click();
	await expect
		.element(page.getByTestId(`recurring-strip-day-${month}-20`))
		.toBeVisible();
	await page.getByTestId(`recurring-strip-day-${month}-20`).click();
	await expect
		.element(page.getByTestId(`recurring-strip-day-${month}-20`))
		.toHaveAttribute("aria-pressed", "true");

	await page.getByRole("button", { name: "Next month" }).click();

	// The strip never unmounted, so it still holds the 20th of the old month.
	// That day is gone; the strip opens on the new month's first day with an
	// occurrence.
	// Checked straight after the click, not retried: a Loading state that came
	// and went would already have unmounted the strip.
	expect(page.getByText(`Loading ${formatMonth(next)}…`).query()).toBeNull();
	await expect
		.element(page.getByTestId(`recurring-strip-day-${next}-03`))
		.toHaveAttribute("aria-pressed", "true");
	await expect
		.element(
			page
				.getByRole("list", { name: /^Agenda for / })
				.getByTestId(`recurring-occurrence-bill-${next}-03`),
		)
		.toBeVisible();
});

describe("Detected Recurring tab", () => {
	function detected(patternKey: string) {
		return page.getByTestId(`detected-recurring-${patternKey}`);
	}

	it("lists each candidate's Payee, history, suggested frequency and autoPost", async () => {
		const requests = await renderPage();
		await page.getByRole("tab", { name: "Detected Recurring" }).click();

		const list = page.getByRole("list", { name: "Detected Recurring" });
		await expect.element(list).toBeVisible();
		await expect
			.poll(() => list.getByTestId(/^detected-recurring-/).elements().length)
			.toBe(2);
		const apple = detected('["apple","monthly","-299"]');
		await expect.element(apple).toMatchTextContent("Apple");
		await expect.element(apple).toMatchTextContent("Monthly");
		await expect.element(apple).toMatchTextContent("Checking · Subscriptions");
		await expect.element(apple).toMatchTextContent("-$2.99");
		await expect.element(apple).toMatchTextContent("Auto-post suggested");
		const history = apple.getByRole("list", { name: "Apple history" });
		expect(
			history
				.getByRole("listitem")
				.elements()
				.map((item) => item.textContent),
		).toEqual([
			"Mar 3, 2026-$2.99",
			"Feb 3, 2026-$2.99",
			"Jan 3, 2026-$2.99",
			"Dec 3, 2025-$2.99",
		]);

		const power = detected('["city power","monthly","-*"]');
		await expect.element(power).toMatchTextContent("City Power");
		await expect.element(power).toMatchTextContent("-$45.12 to -$120.04");
		await expect
			.element(power)
			.toMatchTextContent("Amounts vary: auto-post not suggested");
		await expect
			.element(power.getByRole("list", { name: "City Power history" }))
			.toMatchTextContent("Mar 5, 2026-$45.12");
		expect(
			requests.mock.calls.filter(
				([url]) => url === "/api/budgets/budget/recurring/detected",
			),
		).toHaveLength(1);
	});

	it("shows only the latest six transactions until the rest are shown", async () => {
		const weekly = Array.from({ length: 8 }, (_, index) => ({
			transactionId: `w${index}`,
			date: `2026-02-${String(index * 3 + 1).padStart(2, "0")}`,
			amount: -1_000,
		}));
		await renderPage(undefined, TIMEZONE, {
			fetchDetected: async () =>
				Response.json([
					candidate({
						patternKey: "weekly",
						frequency: "weekly",
						history: weekly,
					}),
				]),
		});
		await page.getByRole("tab", { name: "Detected Recurring" }).click();

		const history = page.getByRole("list", { name: "Apple history" });
		await expect
			.poll(() => history.getByRole("listitem").elements().length)
			.toBe(6);
		await expect.element(history).toMatchTextContent("Feb 22, 2026");
		await expect.element(history).not.toMatchTextContent("Feb 4, 2026");
		await page.getByRole("button", { name: "Show all 8" }).click();
		await expect
			.poll(() => history.getByRole("listitem").elements().length)
			.toBe(8);
		await expect.element(history).toMatchTextContent("Feb 1, 2026");
	});

	it("masks every candidate amount under Hide Amounts", async () => {
		await renderPage();
		await page.getByRole("tab", { name: "Detected Recurring" }).click();
		const list = page.getByRole("list", { name: "Detected Recurring" });
		await expect.element(list).toMatchTextContent("$");

		await page.getByRole("button", { name: "Hide Amounts" }).click();

		await expect
			.element(detected('["city power","monthly","-*"]'))
			.toMatchTextContent("•••••• to ••••••");
		await expect.element(list).not.toMatchTextContent("$");
		await expect.element(list).not.toMatchTextContent(/\d\.\d\d/);
	});

	it("shows when nothing is detected", async () => {
		await renderPage(undefined, TIMEZONE, {
			fetchDetected: async () => Response.json([]),
		});
		await page.getByRole("tab", { name: "Detected Recurring" }).click();
		await expect
			.element(page.getByText(/^No recurring patterns detected\./))
			.toBeVisible();
	});

	it("shows a failed detection", async () => {
		await renderPage(undefined, TIMEZONE, {
			fetchDetected: async () =>
				Response.json({ error: "Budget not found" }, { status: 404 }),
		});
		await page.getByRole("tab", { name: "Detected Recurring" }).click();
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("Budget not found");
	});
	describe("Add to Recurring and Dismiss", () => {
		const APPLE = '["apple","monthly","-299"]';
		const POWER = '["city power","monthly","-*"]';
		const PROMOTE = "/api/budgets/budget/recurring/detected/promote";
		const DISMISS = "/api/budgets/budget/recurring/detected/dismiss";

		/** An Editor's tab over a fake API whose writes remove the candidate. */
		async function renderEditable(
			answer?: (url: string) => Response | undefined,
		) {
			let detectedNow = [...DETECTED];
			const api = await renderRecurring({
				schedules: [],
				readOnly: false,
				fetchDetected: async () => Response.json(detectedNow),
				write: async (url, init) => {
					const failure = answer?.(url);
					if (failure) return failure;
					const { patternKey } = JSON.parse(String(init?.body));
					detectedNow = detectedNow.filter((c) => c.patternKey !== patternKey);
					return url === PROMOTE
						? Response.json({ id: "new" }, { status: 201 })
						: Response.json({ patternKey });
				},
			});
			await page.getByRole("tab", { name: "Detected Recurring" }).click();
			await expect.element(detected(APPLE)).toBeVisible();
			return api;
		}

		it("promotes a candidate with its suggested frequency and autoPost", async () => {
			const api = await renderEditable();
			const apple = detected(APPLE);

			await apple.getByRole("button", { name: "Add to Recurring" }).click();
			await expect
				.element(apple.getByLabelText("Frequency"))
				.toMatchTextContent("Monthly");
			await expect
				.element(apple.getByRole("checkbox", { name: "Auto-post on due date" }))
				.toBeChecked();
			await apple.getByRole("button", { name: "Add schedule" }).click();

			await expect.element(apple).not.toBeInTheDocument();
			expect(api.writes).toEqual([
				{
					method: "POST",
					path: PROMOTE,
					body: { patternKey: APPLE, frequency: "monthly", autoPost: true },
				},
			]);
			await expect.element(detected(POWER)).toBeVisible();
		});

		it("promotes with an edited frequency and autoPost", async () => {
			const api = await renderEditable();
			const power = detected(POWER);

			await power.getByRole("button", { name: "Add to Recurring" }).click();
			const autoPost = power.getByRole("checkbox", {
				name: "Auto-post on due date",
			});
			await expect.element(autoPost).not.toBeChecked();
			await autoPost.click();
			await power.getByLabelText("Frequency").click();
			await page.getByRole("option", { name: "Weekly" }).click();
			await power.getByRole("button", { name: "Add schedule" }).click();

			await expect.element(power).not.toBeInTheDocument();
			expect(api.writes).toEqual([
				{
					method: "POST",
					path: PROMOTE,
					body: { patternKey: POWER, frequency: "weekly", autoPost: true },
				},
			]);
		});

		it("cancels a promotion without writing", async () => {
			const api = await renderEditable();
			const apple = detected(APPLE);

			await apple.getByRole("button", { name: "Add to Recurring" }).click();
			await apple.getByRole("button", { name: "Cancel" }).click();

			await expect
				.element(apple.getByRole("button", { name: "Add schedule" }))
				.not.toBeInTheDocument();
			await expect
				.element(apple.getByRole("button", { name: "Add to Recurring" }))
				.toBeVisible();
			expect(api.writes).toEqual([]);
		});

		it("shows a failed promotion and keeps the candidate", async () => {
			await renderEditable((url) =>
				url === PROMOTE
					? Response.json({ error: "Account is closed" }, { status: 422 })
					: undefined,
			);
			const apple = detected(APPLE);

			await apple.getByRole("button", { name: "Add to Recurring" }).click();
			await apple.getByRole("button", { name: "Add schedule" }).click();

			await expect
				.element(apple.getByRole("alert"))
				.toHaveTextContent("Account is closed");
			await expect.element(apple).toBeVisible();
		});

		it("dismisses a candidate and leaves the others", async () => {
			const api = await renderEditable();

			await detected(APPLE).getByRole("button", { name: "Dismiss" }).click();

			await expect.element(detected(APPLE)).not.toBeInTheDocument();
			await expect.element(detected(POWER)).toBeVisible();
			expect(api.writes).toEqual([
				{ method: "POST", path: DISMISS, body: { patternKey: APPLE } },
			]);
		});

		it("shows a Viewer the candidates without actions", async () => {
			await renderPage();
			await page.getByRole("tab", { name: "Detected Recurring" }).click();

			await expect.element(detected(APPLE)).toBeVisible();
			await expect
				.element(page.getByRole("button", { name: "Add to Recurring" }))
				.not.toBeInTheDocument();
			await expect
				.element(page.getByRole("button", { name: "Dismiss" }))
				.not.toBeInTheDocument();
		});
	});
});

it("says a schedule needs a Category in place of Enter Now, keeping Skip", async () => {
	const month = getCurrentMonth();
	await renderPage(
		async (m) =>
			Response.json({
				...monthOf(m),
				occurrences: [
					occurrence({
						scheduleId: "invest",
						dueDate: `${m}-22`,
						payeeName: null,
						transferAccountName: "Brokerage",
						categoryName: null,
						needsCategory: true,
					}),
					occurrence({
						scheduleId: "skipped",
						dueDate: `${m}-24`,
						needsCategory: true,
						status: "skipped",
						override: "skipped",
					}),
				],
			}),
		TIMEZONE,
		{ readOnly: false },
	);
	const reason = "Add a Category to this schedule to Enter Now";
	const open = row("invest", `${month}-22`);

	await expect.element(open.getByText(reason)).toBeVisible();
	await expect
		.element(open.getByRole("button", { name: /^Enter Now/ }))
		.not.toBeInTheDocument();
	await expect
		.element(open.getByRole("button", { name: /^Skip/ }))
		.toBeVisible();
	// Nothing to enter anyway, so there is nothing to explain.
	await expect
		.element(row("skipped", `${month}-24`).getByText(reason))
		.not.toBeInTheDocument();
});
