import { describe, it } from "vitest";
import { ReadyToAssign } from "@/components/budget/ready-to-assign";
import { captureVisual } from "../capture";
import { renderVisual } from "../helpers";

const positiveBreakdown = {
	inflows: 450000,
	leftoverFromPriorMonth: 25000,
	assignedThisMonth: -350000,
	assignedInFuture: 0,
	priorCashOverspent: 0,
	stealingFromFuture: 0,
};

const overspentBreakdown = {
	inflows: 300000,
	leftoverFromPriorMonth: 0,
	assignedThisMonth: -345000,
	assignedInFuture: 0,
	priorCashOverspent: 0,
	stealingFromFuture: 15000,
};

describe("ReadyToAssign visual tracer", () => {
	it("renders positive Ready to Assign in dark theme", async () => {
		const { root } = await renderVisual(
			<div className="max-w-md">
				<ReadyToAssign
					amount={125000}
					currency="USD"
					breakdown={positiveBreakdown}
					readOnly={false}
					onCoverOverspending={() => {}}
				/>
			</div>,
			{ theme: "dark", viewport: { width: 520, height: 260 } },
		);

		await captureVisual(root, "ready-to-assign-positive-dark");
	});

	it("renders overspent Ready to Assign in light theme without leaking dark mode", async () => {
		const { root } = await renderVisual(
			<div className="max-w-md">
				<ReadyToAssign
					amount={-45000}
					currency="USD"
					breakdown={overspentBreakdown}
					readOnly={false}
					onCoverOverspending={() => {}}
				/>
			</div>,
			{ theme: "light", viewport: { width: 520, height: 320 } },
		);

		await captureVisual(root, "ready-to-assign-overspent-light");
	});
});
