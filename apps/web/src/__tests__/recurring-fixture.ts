// Playwright loads this through `visual/fixtures/recurring.ts`, so its imports
// must stay type-only.
import type { RecurringOccurrenceDto } from "@/lib/contracts/recurring";

/**
 * A complete `RecurringOccurrenceDto` for tests and visual specs: an upcoming,
 * unresolved monthly Apple bill of an Active schedule on Checking.
 */
export function makeRecurringOccurrence(
	overrides?: Partial<RecurringOccurrenceDto>,
): RecurringOccurrenceDto {
	// Annotated so a new required field fails to compile until it gets a default.
	const defaults: RecurringOccurrenceDto = {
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
	};
	return { ...defaults, ...overrides };
}
