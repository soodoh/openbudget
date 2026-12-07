import { describe, expect, it } from "vitest";
import {
	ruleDraft,
	ruleEditorTargetFromSearch,
	validateRuleEditorSearch,
} from "@/components/rules/rule-editor-draft";

/** Settings > Rules links that open the rule editor. */
describe("rule editor search params", () => {
	it("opens a saved rule by ID", () => {
		expect(
			ruleEditorTargetFromSearch(validateRuleEditorSearch({ rule: "r-1" })),
		).toEqual({ ruleId: "r-1" });
	});

	it("keeps a pre-filled draft whose condition is still blank", () => {
		const draft = ruleDraft({
			name: "Rename to Blue Bottle",
			actions: { setPayeeId: "p-blue-bottle" },
		});

		expect(
			ruleEditorTargetFromSearch(validateRuleEditorSearch({ draft })),
		).toEqual({ draft });
	});

	it("drops a draft that is not a rule", () => {
		expect(validateRuleEditorSearch({ draft: "nope", rule: 4 })).toEqual({});
	});
});
