import { describe, it } from "vitest";
import { TargetEditor } from "@/components/budget/target-editor";
import type { TargetProgress, TargetSpec } from "@/lib/contracts/budget";
import { captureVisual } from "../capture";
import { renderVisual, type VisualViewportPreset } from "../helpers";

function target(overrides: Partial<TargetSpec>): TargetSpec {
	return {
		type: null,
		cadence: "monthly",
		rolloverBehavior: "set_aside",
		amount: 40000,
		dayOfWeek: null,
		dayOfMonth: null,
		intervalCount: null,
		intervalUnit: null,
		targetDate: null,
		startMonth: null,
		nextResetDate: null,
		legacyType: null,
		monthlyContribution: null,
		...overrides,
	};
}

const progress: TargetProgress = {
	baseline: 40000,
	funded: 15000,
	shortfall: 25000,
	dueDate: "2026-03-20",
};

interface Variant {
	target: TargetSpec | null;
	progress?: TargetProgress;
	snoozed?: boolean;
	cardPayment?: boolean;
}

const VARIANTS: Record<string, Variant> = {
	monthly: { target: target({ dayOfMonth: 20 }), progress },
	weekly: {
		target: target({ cadence: "weekly", amount: 8000, dayOfWeek: 5 }),
		progress,
	},
	"custom-repeating": {
		target: target({
			cadence: "custom",
			amount: 120000,
			targetDate: "2026-09-01",
			startMonth: "2026-03",
			intervalCount: 6,
			intervalUnit: "months",
		}),
		progress: { ...progress, dueDate: "2026-09-01" },
	},
	snoozed: {
		target: target({ dayOfMonth: 20 }),
		progress,
		snoozed: true,
	},
	"card-payoff-new": { target: null, cardPayment: true },
	"card-payoff-dated": {
		target: target({
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			amount: 0,
			targetDate: "2026-08-31",
		}),
		progress,
		cardPayment: true,
	},
	"card-payoff-replace": {
		target: target({ dayOfMonth: 20 }),
		progress,
		cardPayment: true,
	},
};

// The inspector's two homes: the desktop `w-80` aside and the phone sheet.
const CONTAINERS: Record<VisualViewportPreset, string> = {
	desktop: "w-80 rounded-lg border bg-card p-4 text-sm",
	phone: "w-full px-4 text-sm",
};

describe.each(["desktop", "phone"] as const)(
	"TargetEditor on %s",
	(viewport) => {
		it.each(Object.keys(VARIANTS))("renders the %s state", async (name) => {
			const variant = VARIANTS[name];
			const { root } = await renderVisual(
				<div className={CONTAINERS[viewport]}>
					<TargetEditor
						budgetId="budget-1"
						categoryId="c-1"
						target={variant.target}
						progress={variant.progress ?? null}
						targetSnoozed={variant.snoozed ?? false}
						canSnooze={!variant.cardPayment}
						cardPayment={variant.cardPayment ?? false}
						funding={{
							month: "2026-03",
							assigned: 15000,
							activity: 0,
							available: 15000,
						}}
						currency="USD"
						readOnly={false}
						onError={(error) => {
							throw error;
						}}
					/>
				</div>,
				{
					viewport,
					// The phone sheet is full width; the desktop aside is not.
					wrapperClassName: `bg-background text-foreground py-4 ${
						viewport === "phone" ? "w-full" : "w-fit min-w-90"
					}`,
				},
			);

			await captureVisual(root, `target-${name}-${viewport}`);
		});
	},
);
