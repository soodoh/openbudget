/**
 * Recurring API responses shared by the component visual specs and the
 * full-app E2E visual specs. Every date is literal and the month's `today` is
 * pinned, so nothing here depends on the wall clock. Only types are imported,
 * so both Vite and Playwright can load it.
 */
import type {
	DetectedRecurringCandidateDto,
	RecurringMonthDto,
	RecurringOccurrenceDto,
} from "../../src/lib/contracts/recurring";

export const RECURRING_TODAY = "2026-06-15";
export const RECURRING_MONTH = "2026-06";

function occurrence(
	overrides: Partial<RecurringOccurrenceDto> &
		Pick<RecurringOccurrenceDto, "scheduleId" | "dueDate">,
): RecurringOccurrenceDto {
	return {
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

function resolution(
	date: string,
	amount: number,
	via: "schedule" | "link" | "payee",
): NonNullable<RecurringOccurrenceDto["resolution"]> {
	return {
		transactionId: `transaction-${date}`,
		accountId: "checking",
		date,
		amount,
		via,
	};
}

/**
 * One occurrence in each confirmation-gated status, including an Occurrence
 * Link (June 5) and a Skipped Occurrence (June 10).
 */
const WORKED_OCCURRENCES: RecurringOccurrenceDto[] = [
	occurrence({
		scheduleId: "apple",
		dueDate: "2026-06-03",
		status: "paid_as_expected",
		resolution: resolution("2026-06-04", -299, "payee"),
	}),
	occurrence({
		scheduleId: "power",
		dueDate: "2026-06-05",
		payeeName: "City Power",
		categoryName: "Utilities",
		expectedAmount: -5_500,
		status: "paid_amount_changed",
		override: "linked",
		delta: -300,
		resolution: resolution("2026-06-05", -5_800, "link"),
	}),
	occurrence({
		scheduleId: "gym",
		dueDate: "2026-06-08",
		payeeName: "Gym",
		categoryName: "Fitness",
		expectedAmount: -4_000,
		status: "missed",
	}),
	occurrence({
		scheduleId: "streaming",
		dueDate: "2026-06-10",
		payeeName: "Streamflix",
		expectedAmount: -1_599,
		status: "skipped",
		override: "skipped",
	}),
	occurrence({
		scheduleId: "rent",
		dueDate: "2026-06-12",
		payeeName: "Landlord",
		categoryName: "Rent",
		expectedAmount: -150_000,
		awaitingConfirmation: true,
		resolution: resolution("2026-06-12", -150_000, "schedule"),
	}),
	occurrence({
		scheduleId: "salary",
		dueDate: "2026-06-25",
		payeeName: "Employer",
		categoryName: "Ready to Assign",
		expectedAmount: 320_000,
	}),
];

export const WORKED_MONTH: RecurringMonthDto = {
	month: RECURRING_MONTH,
	today: RECURRING_TODAY,
	occurrences: WORKED_OCCURRENCES,
};

/** The worked month with several occurrences sharing June 25. */
export const BUSY_MONTH: RecurringMonthDto = {
	...WORKED_MONTH,
	occurrences: [
		...WORKED_OCCURRENCES,
		occurrence({
			scheduleId: "savings",
			dueDate: "2026-06-25",
			payeeName: null,
			categoryName: null,
			transferAccountName: "Savings",
			expectedAmount: -20_000,
		}),
		occurrence({
			scheduleId: "internet",
			dueDate: "2026-06-25",
			payeeName: "Metropolitan Fiber Internet Cooperative",
			categoryName: "Utilities",
			expectedAmount: -6_500,
		}),
	],
};

export const EMPTY_MONTH: RecurringMonthDto = {
	month: RECURRING_MONTH,
	today: RECURRING_TODAY,
	occurrences: [],
};

/** A stable stream and a variable bill with more history than a card previews. */
export const DETECTED_CANDIDATES: DetectedRecurringCandidateDto[] = [
	{
		patternKey: '["cloud storage","monthly","-299"]',
		payeeId: "cloud",
		payeeName: "Cloud Storage",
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
			{ transactionId: "c1", date: "2026-03-02", amount: -299 },
			{ transactionId: "c2", date: "2026-04-02", amount: -299 },
			{ transactionId: "c3", date: "2026-05-02", amount: -299 },
			{ transactionId: "c4", date: "2026-06-02", amount: -299 },
		],
	},
	{
		patternKey: '["city water","monthly","-*"]',
		payeeId: "water",
		payeeName: "City Water",
		frequency: "monthly",
		amount: -7_150,
		minAmount: -12_004,
		maxAmount: -4_512,
		suggestedAutoPost: false,
		accountId: "checking",
		accountName: "Checking",
		categoryId: null,
		categoryName: null,
		history: [
			{ transactionId: "w1", date: "2025-11-06", amount: -4_512 },
			{ transactionId: "w2", date: "2025-12-06", amount: -6_020 },
			{ transactionId: "w3", date: "2026-01-06", amount: -9_830 },
			{ transactionId: "w4", date: "2026-02-06", amount: -12_004 },
			{ transactionId: "w5", date: "2026-03-06", amount: -8_410 },
			{ transactionId: "w6", date: "2026-04-06", amount: -6_275 },
			{ transactionId: "w7", date: "2026-05-06", amount: -5_390 },
			{ transactionId: "w8", date: "2026-06-06", amount: -7_150 },
		],
	},
];
