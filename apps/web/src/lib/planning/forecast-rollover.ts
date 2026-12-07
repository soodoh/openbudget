import {
	addMonths,
	type FlexBucket,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import type { RolloverSettings } from "@/lib/contracts/forecast";

/**
 * A change to a target's Rollover balance that is not Planned or Actual.
 * `move`: adds `amount` (signed) to the target's Remaining in `month`; a Move
 * between two targets is one `move` on each with opposite signs. `reset`:
 * replaces the prior Rollover in `month` with `balance`. Both only apply in a
 * month where the target's Rollover is active.
 */
export type RolloverAdjustment =
	| { kind: "move"; month: Month; amount: Minor }
	| { kind: "reset"; month: Month; balance: Minor };

/** An explicit Rollover change for one target (see `setRolloverInput`). */
export type RolloverChange =
	| { enabled: true; startMonth: Month; startBalance?: Minor }
	| { enabled: false; disabledFromMonth?: Month };

export interface RolloverMonth {
	/** Rollover applies in this month. */
	active: boolean;
	/** Balance carried in from the previous month (0 when inactive). */
	rolloverCarry: Minor;
	/** `rolloverCarry + Planned − Actual` plus any Moves in the month. */
	remaining: Minor;
}

export const ROLLOVER_OFF: RolloverSettings = {
	enabled: false,
	startMonth: null,
	startBalance: 0,
	disabledFromMonth: null,
};

/**
 * Whether Rollover applies in `month`: on or after the start month and, after
 * a disable, before the disabled-from month.
 */
export function isRolloverActive(
	settings: RolloverSettings,
	month: Month,
): boolean {
	if (settings.startMonth === null || month < settings.startMonth) return false;
	if (settings.disabledFromMonth !== null) {
		return month < settings.disabledFromMonth;
	}
	return settings.enabled;
}

/**
 * The earliest month whose Planned and Actual decide the Rollover of any of
 * `settings` in months from `firstMonth` on: the earliest start month of a
 * target whose Rollover is already active in `firstMonth`, else `firstMonth`.
 * Loaders fetch Actual from this month so every series is complete.
 */
export function rolloverSeriesStart(
	settings: Iterable<RolloverSettings>,
	firstMonth: Month,
): Month {
	let start = firstMonth;
	for (const s of settings) {
		if (s.startMonth === null || s.startMonth >= start) continue;
		if (isRolloverActive(s, firstMonth)) start = s.startMonth;
	}
	return start;
}

/**
 * One target's signed Rollover series through `months` (contiguous, oldest
 * first): Remaining is prior Rollover plus Planned minus Actual, positive and
 * negative balances both carry, across year boundaries. Months before
 * `months[0]` back to the start month are walked so the first requested month
 * carries correctly; `planned` and `actual` must cover them.
 */
export function computeRolloverSeries(input: {
	months: readonly Month[];
	settings: RolloverSettings;
	planned: (month: Month) => Minor;
	actual: (month: Month) => Minor;
	adjustments?: readonly RolloverAdjustment[];
}): Map<Month, RolloverMonth> {
	const result = new Map<Month, RolloverMonth>();
	const first = input.months[0];
	const last = input.months.at(-1);
	if (first === undefined || last === undefined) return result;
	const wanted = new Set(input.months);
	const adjustments = input.adjustments ?? [];
	let carry: Minor = 0;
	for (
		let month = rolloverSeriesStart([input.settings], first);
		month <= last;
		month = addMonths(month, 1)
	) {
		const active = isRolloverActive(input.settings, month);
		let rolloverCarry: Minor = 0;
		let moved: Minor = 0;
		if (active) {
			rolloverCarry =
				month === input.settings.startMonth
					? input.settings.startBalance
					: carry;
			for (const adjustment of adjustments) {
				if (adjustment.month !== month) continue;
				if (adjustment.kind === "reset") rolloverCarry = adjustment.balance;
				else moved += adjustment.amount;
			}
		}
		const remaining =
			rolloverCarry + input.planned(month) - input.actual(month) + moved;
		carry = active ? remaining : 0;
		if (wanted.has(month)) {
			result.set(month, { active, rolloverCarry, remaining });
		}
	}
	return result;
}

/**
 * The settings after an explicit Rollover change. Enabling (or re-enabling)
 * starts at `startMonth` with the signed `startBalance` (default 0) and clears
 * any disable. Disabling is non-destructive: it keeps the start so earlier
 * months keep their Remaining, and stops Rollover from `disabledFromMonth`
 * (default `currentMonth`).
 */
export function planRolloverChange(
	current: RolloverSettings,
	change: RolloverChange,
	currentMonth: Month,
): RolloverSettings {
	if (change.enabled) {
		return {
			enabled: true,
			startMonth: change.startMonth,
			startBalance: change.startBalance ?? 0,
			disabledFromMonth: null,
		};
	}
	return {
		...current,
		enabled: false,
		disabledFromMonth: change.disabledFromMonth ?? currentMonth,
	};
}

/** Rollover starts on for Non-Monthly targets and off for Fixed and Flex. */
export function defaultRolloverForBucket(bucket: FlexBucket): boolean {
	return bucket === "non_monthly";
}

/**
 * The bucket default for a target whose Rollover was never configured, or
 * null when nothing changes. Turning the default on starts Rollover in
 * `currentMonth` with no starting balance; turning it off disables it from
 * `currentMonth`, keeping earlier months.
 */
export function planRolloverDefault(
	current: RolloverSettings,
	bucket: FlexBucket,
	currentMonth: Month,
): RolloverSettings | null {
	const on = defaultRolloverForBucket(bucket);
	if (on === current.enabled) return null;
	return planRolloverChange(
		current,
		on ? { enabled: true, startMonth: currentMonth } : { enabled: false },
		currentMonth,
	);
}
