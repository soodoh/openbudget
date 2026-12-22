import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { RecurringMonthDto } from "@/lib/contracts/recurring";
import {
	DEFAULT_ACCOUNTS,
	historyEntry,
	openAllRecurring,
	renderRecurring,
	schedule,
	section,
	TODAY_MONTH,
} from "./all-recurring-harness";

afterEach(() => {
	vi.unstubAllGlobals();
});

const SCHEDULES = [
	schedule({ id: "music", amount: -299 }),
	// A second schedule on the same Payee.
	schedule({ id: "storage", amount: -999, nextDate: `${TODAY_MONTH}-10` }),
	schedule({
		id: "gym",
		status: "paused",
		payeeId: "gym",
		payeeName: "Gym",
		amount: -4_000,
	}),
	schedule({
		id: "old-loan",
		status: "ended",
		payeeId: "bank",
		payeeName: "Old Bank",
		amount: -25_000,
		endDate: "2025-12-01",
	}),
];

function scheduleRow(id: string) {
	return page.getByTestId(`all-recurring-schedule-${id}`);
}

it("groups every schedule into Active, Paused and Ended and lists two schedules on one Payee separately", async () => {
	await renderRecurring({ schedules: SCHEDULES });
	await openAllRecurring();

	const sections = {
		active: ["music", "storage"],
		paused: ["gym"],
		ended: ["old-loan"],
	} as const;
	for (const [status, ids] of Object.entries(sections)) {
		const group = section(status as keyof typeof sections);
		await expect.element(group).toBeVisible();
		await expect
			.element(group.getByRole("heading"))
			.toMatchTextContent(`(${ids.length})`);
		await expect
			.poll(() =>
				group
					.getByRole("listitem")
					.elements()
					.map((item) => item.dataset.testid),
			)
			.toEqual(ids.map((id) => `all-recurring-schedule-${id}`));
	}
	await expect.element(scheduleRow("music")).toMatchTextContent("Apple");
	await expect.element(scheduleRow("storage")).toMatchTextContent("Apple");
	await expect.element(scheduleRow("music")).toMatchTextContent("$2.99");
	await expect.element(scheduleRow("storage")).toMatchTextContent("$9.99");
	await expect
		.element(scheduleRow("music"))
		.toMatchTextContent(`Next ${TODAY_MONTH}-28`);
	await expect
		.element(scheduleRow("storage"))
		.toMatchTextContent(`Next ${TODAY_MONTH}-10`);
	// Paused schedules do not project future occurrences, so no Next date is shown.
	await expect.element(scheduleRow("gym")).not.toMatchTextContent("Next ");
	await expect
		.element(scheduleRow("old-loan"))
		.toMatchTextContent("Ended 2025-12-01");
	await expect.element(scheduleRow("old-loan")).not.toMatchTextContent("Next ");
});

it("shows an empty line for a lifecycle section with no schedules", async () => {
	await renderRecurring({ schedules: [SCHEDULES[0]] });
	await openAllRecurring();

	await expect
		.element(section("paused"))
		.toMatchTextContent("No paused schedules.");
	await expect
		.element(section("ended"))
		.toMatchTextContent("No ended schedules.");
});

it("expands a schedule to its historical linked occurrences, each schedule on its own", async () => {
	await renderRecurring({
		schedules: SCHEDULES,
		history: {
			music: [
				historyEntry({ scheduleId: "music", dueDate: "2026-02-03" }),
				historyEntry({
					scheduleId: "music",
					dueDate: "2026-01-03",
					status: "paid_amount_changed",
					delta: -51,
					resolution: {
						transactionId: "t0",
						accountId: "checking",
						date: "2026-01-03",
						amount: -350,
						via: "schedule",
					},
				}),
				historyEntry({
					scheduleId: "music",
					dueDate: "2025-02-03",
					resolution: {
						transactionId: "t-2025",
						accountId: "checking",
						date: "2025-02-03",
						amount: -299,
						via: "schedule",
					},
				}),
			],
			"old-loan": [
				historyEntry({
					scheduleId: "old-loan",
					scheduleStatus: "ended",
					dueDate: "2025-11-01",
					payeeName: "Old Bank",
					expectedAmount: -25_000,
				}),
			],
		},
	});
	await openAllRecurring();

	await page
		.getByRole("button", { name: /Show history of Apple/ })
		.first()
		.click();
	const history = page.getByRole("list", { name: "History of Apple" });
	await expect.element(history).toBeVisible();
	await expect
		.poll(() =>
			history
				.getByRole("listitem")
				.elements()
				.map((item) => item.dataset.testid),
		)
		.toEqual([
			"recurring-occurrence-music-2026-02-03",
			"recurring-occurrence-music-2026-01-03",
			"recurring-occurrence-music-2025-02-03",
		]);
	await expect
		.element(page.getByTestId("recurring-occurrence-music-2026-02-03"))
		.toMatchTextContent("Tue, Feb 3, 2026");
	await expect
		.element(page.getByTestId("recurring-occurrence-music-2025-02-03"))
		.toMatchTextContent("Mon, Feb 3, 2025");
	await expect
		.element(page.getByTestId("recurring-occurrence-music-2026-01-03"))
		.toMatchTextContent("Paid (amount changed)");
	// The history is read-only: no occurrence actions.
	await expect
		.element(history.getByRole("button", { name: /Skip|Pause|End/ }))
		.not.toBeInTheDocument();

	// The other Apple schedule has no linked occurrences of its own.
	await page.getByRole("button", { name: "Show history of Apple" }).click();
	await expect
		.element(scheduleRow("storage"))
		.toMatchTextContent("No posted or linked occurrences yet.");

	// An Ended schedule keeps its history.
	await page.getByRole("button", { name: "Show history of Old Bank" }).click();
	await expect
		.element(page.getByTestId("recurring-occurrence-old-loan-2025-11-01"))
		.toMatchTextContent("Sat, Nov 1, 2025");
});

it("pauses, resumes and ends a schedule from the tab, moving it between sections", async () => {
	const api = await renderRecurring({ schedules: SCHEDULES });
	await openAllRecurring();

	await scheduleRow("music")
		.getByRole("button", { name: "Pause Apple" })
		.click();
	await expect
		.poll(() => section("paused").getByRole("listitem").elements().length)
		.toBe(2);
	expect(api.writes).toEqual([
		{
			method: "PATCH",
			path: "/api/budgets/budget/scheduled-transactions/music",
			body: { status: "paused" },
		},
	]);
	// Its sibling on the same Payee stays Active.
	await expect
		.element(section("active").getByTestId("all-recurring-schedule-storage"))
		.toBeVisible();
	await expect
		.element(section("paused").getByTestId("all-recurring-schedule-music"))
		.toBeVisible();
	await expect
		.element(section("paused").getByTestId("all-recurring-schedule-music"))
		.not.toMatchTextContent("Next ");

	await section("paused")
		.getByTestId("all-recurring-schedule-music")
		.getByRole("button", { name: "Resume Apple" })
		.click();
	await expect
		.element(section("active").getByTestId("all-recurring-schedule-music"))
		.toMatchTextContent(`Next ${TODAY_MONTH}-28`);

	await scheduleRow("storage")
		.getByRole("button", { name: "End Apple" })
		.click();
	await expect
		.element(section("ended").getByTestId("all-recurring-schedule-storage"))
		.toBeVisible();
	expect(api.writes.map(({ body }) => body)).toEqual([
		{ status: "paused" },
		{ status: "active" },
		{ status: "ended" },
	]);
	// An Ended schedule can be resumed but not ended again.
	const ended = section("ended").getByTestId("all-recurring-schedule-storage");
	await expect
		.element(ended.getByRole("button", { name: "Resume Apple" }))
		.toBeVisible();
	await expect
		.element(ended.getByRole("button", { name: "End Apple" }))
		.not.toBeInTheDocument();
});

it("shows an action error and leaves the schedule where it was when Pause fails", async () => {
	await renderRecurring({
		schedules: SCHEDULES,
		write: async () => Response.json({ error: "Not allowed" }, { status: 403 }),
	});
	await openAllRecurring();
	await scheduleRow("music")
		.getByRole("button", { name: "Pause Apple" })
		.click();

	await expect
		.element(page.getByRole("alert"))
		.toMatchTextContent("Not allowed");
	await expect
		.element(section("active").getByTestId("all-recurring-schedule-music"))
		.toBeVisible();
});

it("edits a schedule with the register's schedule editor, updating that one schedule", async () => {
	const api = await renderRecurring({ schedules: SCHEDULES });
	await openAllRecurring();

	await scheduleRow("storage")
		.getByRole("button", { name: "Edit Apple" })
		.click();
	await expect
		.element(page.getByRole("heading", { name: "Edit Scheduled Transaction" }))
		.toBeVisible();
	await expect
		.element(page.getByLabelText("Outflow (USD)"))
		.toHaveValue("9.99");
	await page.getByLabelText("Outflow (USD)").fill("12.99");
	await page.getByRole("button", { name: "Save Changes" }).click();

	await expect.poll(() => api.writes.length).toBe(1);
	expect(api.writes[0]).toEqual({
		method: "PATCH",
		path: "/api/budgets/budget/scheduled-transactions/storage",
		body: { amount: -1_299 },
	});
	await expect.element(scheduleRow("storage")).toMatchTextContent("$12.99");
	// The sibling schedule is untouched.
	await expect.element(scheduleRow("music")).toMatchTextContent("$2.99");
});

it("disables Edit until accounts finish loading so the editor opens with the schedule's account selected", async () => {
	let releaseAccounts!: () => void;
	const accountsGate = new Promise<void>((resolve) => {
		releaseAccounts = resolve;
	});
	const api = await renderRecurring({
		schedules: [SCHEDULES[0]],
		fetchAccounts: async () => {
			await accountsGate;
			return Response.json(DEFAULT_ACCOUNTS);
		},
	});
	await openAllRecurring();

	const addButton = page.getByRole("button", { name: "Add schedule" });
	const editButton = scheduleRow("music").getByRole("button", {
		name: "Edit Apple",
	});
	await expect.element(addButton).toBeDisabled();
	await expect.element(editButton).toBeDisabled();

	releaseAccounts();
	await expect.element(addButton).toBeEnabled();
	await expect.element(editButton).toBeEnabled();

	await editButton.click();
	await expect
		.element(page.getByRole("heading", { name: "Edit Scheduled Transaction" }))
		.toBeVisible();
	await page.getByLabelText("Outflow (USD)").fill("4.99");
	await page.getByRole("button", { name: "Save Changes" }).click();

	await expect.poll(() => api.writes.length).toBe(1);
	expect(api.writes[0]).toEqual({
		method: "PATCH",
		path: "/api/budgets/budget/scheduled-transactions/music",
		body: { amount: -499 },
	});
	await expect.element(scheduleRow("music")).toMatchTextContent("$4.99");
});

it("creates a schedule from the tab", async () => {
	const api = await renderRecurring({ schedules: [SCHEDULES[0]] });
	await openAllRecurring();

	await page.getByRole("button", { name: "Add schedule" }).click();
	await expect
		.element(page.getByRole("heading", { name: "Add Scheduled Transaction" }))
		.toBeVisible();
	await page.getByLabelText("Outflow (USD)").fill("15");
	await page.getByRole("button", { name: "Create Schedule" }).click();

	await expect.poll(() => api.writes.length).toBe(1);
	expect(api.writes[0]).toMatchObject({
		method: "POST",
		path: "/api/budgets/budget/scheduled-transactions",
		body: { accountId: "checking", amount: -1_500, status: "active" },
	});
	await expect
		.poll(() => section("active").getByRole("listitem").elements().length)
		.toBe(2);
});

it("is read-only for a Viewer: no actions, but history still opens", async () => {
	const api = await renderRecurring({
		schedules: SCHEDULES,
		readOnly: true,
		history: { music: [historyEntry({ scheduleId: "music" })] },
	});
	await openAllRecurring();

	await expect.element(section("active")).toBeVisible();
	for (const name of [
		"Add schedule",
		/^Edit /,
		/^Pause /,
		/^Resume /,
		/^End /,
	]) {
		await expect
			.element(page.getByRole("button", { name }))
			.not.toBeInTheDocument();
	}
	await page
		.getByRole("button", { name: /Show history of Apple/ })
		.first()
		.click();
	await expect
		.element(page.getByTestId("recurring-occurrence-music-2026-02-03"))
		.toBeVisible();
	expect(api.writes).toEqual([]);
});

function monthWithSchedules(
	status: "active" | "paused" | "ended",
): (api: unknown) => RecurringMonthDto {
	return () => ({
		month: TODAY_MONTH as RecurringMonthDto["month"],
		today: `${TODAY_MONTH}-15`,
		occurrences: [
			{
				scheduleId: "music",
				dueDate: `${TODAY_MONTH}-28`,
				scheduleStatus: status,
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
				resolution:
					status === "active"
						? null
						: {
								transactionId: "t1",
								accountId: "checking",
								date: `${TODAY_MONTH}-28`,
								amount: -299,
								via: "link",
							},
			},
		],
	});
}

it("pauses a schedule from one of its occurrences in the List, and the tab agrees", async () => {
	const api = await renderRecurring({
		schedules: SCHEDULES,
		month: (state) =>
			monthWithSchedules(
				state.schedules.find((s) => s.id === "music")?.status ?? "active",
			)(state),
	});
	const row = page.getByTestId(`recurring-occurrence-music-${TODAY_MONTH}-28`);
	await row.getByRole("button", { name: /^Pause Apple/ }).click();

	await expect.poll(() => api.writes.length).toBe(1);
	expect(api.writes[0]).toEqual({
		method: "PATCH",
		path: "/api/budgets/budget/scheduled-transactions/music",
		body: { status: "paused" },
	});
	// The occurrence now belongs to a Paused schedule: Resume, not Pause or Skip.
	await expect
		.element(row.getByRole("button", { name: /^Resume Apple/ }))
		.toBeVisible();
	await expect
		.element(row.getByRole("button", { name: /^Pause Apple/ }))
		.not.toBeInTheDocument();
	await expect
		.element(row.getByRole("button", { name: /^Skip Apple/ }))
		.not.toBeInTheDocument();

	await openAllRecurring();
	await expect
		.element(section("paused").getByTestId("all-recurring-schedule-music"))
		.toBeVisible();
});

it("ends a schedule from one of its occurrences in the List", async () => {
	const api = await renderRecurring({
		schedules: SCHEDULES,
		month: (state) =>
			monthWithSchedules(
				state.schedules.find((s) => s.id === "music")?.status ?? "active",
			)(state),
	});
	const row = page.getByTestId(`recurring-occurrence-music-${TODAY_MONTH}-28`);
	await row.getByRole("button", { name: /^End Apple/ }).click();

	await expect.poll(() => api.writes.length).toBe(1);
	expect(api.writes[0].body).toEqual({ status: "ended" });
	// Ended: it can be resumed, not ended again.
	await expect
		.element(row.getByRole("button", { name: /^Resume Apple/ }))
		.toBeVisible();
	await expect
		.element(row.getByRole("button", { name: /^End Apple/ }))
		.not.toBeInTheDocument();
});

it("hides every occurrence action from a Viewer in the List", async () => {
	await renderRecurring({
		schedules: SCHEDULES,
		readOnly: true,
		month: monthWithSchedules("active"),
	});
	const row = page.getByTestId(`recurring-occurrence-music-${TODAY_MONTH}-28`);
	await expect.element(row).toBeVisible();
	await expect.element(row.getByRole("button")).not.toBeInTheDocument();
});

it("masks schedule amounts and history amounts, locks Add and Edit, and keeps lifecycle actions under Hide Amounts", async () => {
	const api = await renderRecurring({
		schedules: SCHEDULES,
		history: { music: [historyEntry({ scheduleId: "music" })] },
	});
	await openAllRecurring();
	await page
		.getByRole("button", { name: /Show history of Apple/ })
		.first()
		.click();
	await expect.element(scheduleRow("music")).toMatchTextContent("$2.99");
	await expect
		.element(page.getByRole("button", { name: "Add schedule" }))
		.toBeVisible();
	await expect
		.element(scheduleRow("music").getByRole("button", { name: "Edit Apple" }))
		.toBeVisible();

	await page.getByRole("button", { name: "Hide Amounts" }).click();

	const active = section("active");
	await expect.element(active).not.toMatchTextContent("$");
	await expect.element(active).not.toMatchTextContent(/\d\.\d\d/);
	await expect.element(scheduleRow("music")).toMatchTextContent("••••••");
	await expect
		.element(page.getByRole("button", { name: "Add schedule" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: /^Edit / }))
		.not.toBeInTheDocument();
	await expect
		.element(scheduleRow("music").getByRole("button", { name: "Pause Apple" }))
		.toBeVisible();
	await expect
		.element(scheduleRow("gym").getByRole("button", { name: "Resume Gym" }))
		.toBeVisible();
	await expect
		.element(scheduleRow("music").getByRole("button", { name: "End Apple" }))
		.toBeVisible();

	await scheduleRow("music")
		.getByRole("button", { name: "Pause Apple" })
		.click();
	await expect
		.element(section("paused").getByTestId("all-recurring-schedule-music"))
		.toBeVisible();
	expect(api.writes).toEqual([
		{
			method: "PATCH",
			path: "/api/budgets/budget/scheduled-transactions/music",
			body: { status: "paused" },
		},
	]);
});

it("immediately closes and resets an open schedule editor dialog when Hide Amounts toggles on", async () => {
	const api = await renderRecurring({ schedules: SCHEDULES });
	await openAllRecurring();

	await scheduleRow("storage")
		.getByRole("button", { name: "Edit Apple" })
		.click();
	await expect
		.element(page.getByRole("heading", { name: "Edit Scheduled Transaction" }))
		.toBeVisible();
	await expect
		.element(page.getByLabelText("Outflow (USD)"))
		.toHaveValue("9.99");

	await userEvent.keyboard("{Alt>}{Shift>}H{/Shift}{/Alt}");

	await expect
		.element(page.getByRole("button", { name: "Hide Amounts" }))
		.toHaveAttribute("aria-pressed", "true");
	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	await expect
		.element(page.getByLabelText("Outflow (USD)"))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Add schedule" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: /^Edit / }))
		.not.toBeInTheDocument();

	// Turning Hide Amounts back off restores Add/Edit without reopening the closed dialog.
	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect
		.element(page.getByRole("button", { name: "Hide Amounts" }))
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(page.getByRole("button", { name: "Add schedule" }))
		.toBeVisible();
	await expect
		.element(scheduleRow("storage").getByRole("button", { name: "Edit Apple" }))
		.toBeVisible();
	await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	expect(api.writes).toEqual([]);
});
