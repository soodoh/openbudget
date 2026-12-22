import { afterEach, beforeEach, expect, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { RecurringPage } from "@/components/recurring/recurring-page";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import type {
	DetectedRecurringCandidateDto,
	RecurringMonthDto,
	RecurringOccurrenceDto,
} from "@/lib/contracts/recurring";
import { makeAccount } from "../src/__tests__/account-fixture";
import { VISUAL_VIEWPORTS } from "../visual-browser-options.mjs";
import { RECURRING_TODAY, WORKED_MONTH } from "./fixtures/recurring";
import {
	renderVisual,
	settleVisualFrame,
	setVisualViewport,
	type VisualTheme,
	type VisualViewportPreset,
} from "./helpers";

/** Every theme at both viewports. */
export const RECURRING_MATRIX = (["light", "dark"] as const).flatMap((theme) =>
	(["desktop", "phone"] as const).map((viewport) => ({ theme, viewport })),
);

/**
 * Pins the browser's `Date`, so the page opens on the fixtures' month however
 * late the specs run. Call once at the top of a spec file.
 */
export function pinRecurringClock(): void {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date(`${RECURRING_TODAY}T12:00:00Z`));
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});
}

export interface RecurringVisualOptions {
	readonly theme: VisualTheme;
	readonly viewport: VisualViewportPreset;
	readonly readOnly?: boolean;
	readonly hideAmounts?: boolean;
	readonly month?: RecurringMonthDto;
	readonly schedules?: ScheduledTransactionDto[];
	readonly history?: Record<string, RecurringOccurrenceDto[]>;
	readonly detected?: DetectedRecurringCandidateDto[];
}

/** Renders the Recurring page over fixed API responses. */
export async function renderRecurringVisual({
	theme,
	viewport,
	readOnly = false,
	hideAmounts = false,
	month = WORKED_MONTH,
	schedules = [],
	history = {},
	detected = [],
}: RecurringVisualOptions) {
	const base = "/api/budgets/budget";
	const responses: Record<string, unknown> = {
		[`${base}/recurring?month=${month.month}`]: month,
		[`${base}/recurring/detected`]: detected,
		[`${base}/scheduled-transactions`]: schedules,
		[`${base}/accounts`]: [
			makeAccount({ id: "checking", budgetId: "budget", name: "Checking" }),
		],
		[`${base}/payees`]: [],
		[`${base}/tags`]: [],
		[`${base}/grid?month=${month.month}`]: {
			currency: "USD",
			month: month.month,
			groups: [],
		},
	};
	for (const { id } of schedules) {
		responses[`${base}/scheduled-transactions/${id}/history`] =
			history[id] ?? [];
	}
	vi.stubGlobal("fetch", async (url: string) => {
		if (!(url in responses)) throw new Error(`Unexpected request ${url}`);
		return Response.json(responses[url]);
	});
	return renderVisual(
		<RecurringPage
			budgetId="budget"
			budgetMode="zero_based"
			currency="USD"
			timezone="UTC"
			readOnly={readOnly}
		/>,
		{
			theme,
			viewport,
			hideAmounts,
			wrapperClassName: "bg-background text-foreground p-4",
		},
	);
}

/**
 * Screenshots the whole element at the preset's width. The viewport grows to
 * the content's height first, as anything below it would be cut off.
 */
export async function captureRecurring(
	root: ReturnType<typeof page.getByTestId>,
	viewport: VisualViewportPreset,
	name: string,
): Promise<void> {
	const { width, height } = VISUAL_VIEWPORTS[viewport];
	await userEvent.unhover(document.body);
	if (document.activeElement instanceof HTMLElement) {
		document.activeElement.blur();
	}
	await setVisualViewport({
		width,
		height: Math.max(height, Math.ceil(root.element().scrollHeight)),
	});
	await settleVisualFrame();
	await expect(root).toMatchScreenshot(name);
}

export async function openRecurringTab(
	name: "All Recurring" | "Detected Recurring",
): Promise<void> {
	await page.getByRole("tab", { name }).click();
}
