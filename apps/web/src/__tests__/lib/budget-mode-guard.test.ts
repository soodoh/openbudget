import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import { forecastLayoutModeRefusal } from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { requireModeAllows } from "@/lib/services/budget-mode-guard";
import { BudgetService } from "@/lib/services/budget-service";
import { createTestDb } from "../test-utils";

describe("requireModeAllows", () => {
	const setup = () => {
		const db = createTestDb();
		const userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Test User",
				email: "test@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		const service = new BudgetService(db);
		return { db, service, userId };
	};
	const refuseForecast = (mode: BudgetMode) =>
		mode === "forecast" ? "Not in Forecast Mode" : null;
	const createError = (message: string, status: 404 | 422) =>
		new Error(`${status}: ${message}`);

	it("passes when the predicate has no refusal", () => {
		const { db, service, userId } = setup();
		const { id } = service.create(userId, { name: "B", mode: "zero_based" });
		expect(() =>
			requireModeAllows(db, id, refuseForecast, { createError }),
		).not.toThrow();
	});

	it("throws the predicate's message as 422", () => {
		const { db, service, userId } = setup();
		const { id } = service.create(userId, { name: "B", mode: "forecast" });
		expect(() =>
			requireModeAllows(db, id, refuseForecast, { createError }),
		).toThrow("422: Not in Forecast Mode");
	});

	it("throws Budget not found as 404 without calling the predicate", () => {
		const { db } = setup();
		expect(() =>
			requireModeAllows(
				db,
				"missing",
				(mode) => forecastLayoutModeRefusal(mode, "category"),
				{ createError },
			),
		).toThrow("404: Budget not found");
	});
});
