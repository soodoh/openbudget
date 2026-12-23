import { it } from "vitest";
import { expectCashFlowShape } from "@/__tests__/cash-flow-shape";
import {
	makeFlexCashFlow,
	makeGroupedCashFlow,
} from "@/__tests__/components/reports/cash-flow-stub";

it.each([false, true])(
	"builds the Flex Bucket report in the service's shape (Spend from Goal: %s)",
	(includeSpendFromGoal) => {
		expectCashFlowShape(makeFlexCashFlow(includeSpendFromGoal));
	},
);

it.each(["category_group", "group_to_category"] as const)(
	"builds the %s report in the service's shape",
	(grouping) => {
		expectCashFlowShape(makeGroupedCashFlow(grouping));
	},
);
