import { describe, expect, it } from "vitest";
import {
	createPlannedResolver,
	type ForecastPlanEntry,
} from "@/lib/planning/forecast-plan-series";

describe("Forecast Planned resolution", () => {
	const dining = { kind: "category", categoryId: "dining" } as const;
	const rent = { kind: "category", categoryId: "rent" } as const;
	const entries: ForecastPlanEntry[] = [
		{
			targetKey: "category:dining",
			entryKind: "from",
			month: "2026-01",
			amount: 50000,
		},
		{
			targetKey: "category:dining",
			entryKind: "month",
			month: "2026-03",
			amount: 60000,
		},
		{
			targetKey: "category:dining",
			entryKind: "from",
			month: "2026-09",
			amount: 52000,
		},
		{
			targetKey: "category:rent",
			entryKind: "month",
			month: "2026-03",
			amount: 150000,
		},
	];
	const planned = createPlannedResolver(entries);

	it("uses a month override, else the latest effective-from value at or before the month, else 0", () => {
		expect(planned(dining, "2025-12")).toBe(0);
		expect(planned(dining, "2026-01")).toBe(50000);
		expect(planned(dining, "2026-03")).toBe(60000);
		expect(planned(dining, "2026-08")).toBe(50000);
		expect(planned(dining, "2035-01")).toBe(52000);
		expect(planned(rent, "2026-03")).toBe(150000);
		expect(planned(rent, "2026-04")).toBe(0);
		expect(planned({ kind: "flex_budget" }, "2026-03")).toBe(0);
	});
});
