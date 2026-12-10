import { z } from "zod";
import type { budget } from "@/db/schema";
import {
	BUDGET_MODES,
	BUDGET_ROLES,
	type BudgetRole,
} from "@/lib/contracts/common";
import { getMinorUnitExponent } from "@/lib/currency";
import { BudgetService } from "@/lib/services/budget-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { apiV1Component } from "../components";
import {
	ApiV1Error,
	dataEnvelope,
	defineBudgetEndpoint,
	defineUserEndpoint,
} from "../endpoint";
import { currencyFields } from "../schemas";

export const apiV1BudgetSchema = apiV1Component(
	"Budget",
	z
		.object({
			id: z.string(),
			name: z.string(),
			mode: z.enum(BUDGET_MODES).describe("Budget Mode"),
			...currencyFields,
			timezone: z.string().describe("IANA time zone the Budget's days use"),
			role: z
				.enum(BUDGET_ROLES)
				.describe("The token owner's current Budget Role in this Budget"),
			created_at: z.iso.datetime(),
			updated_at: z.iso.datetime(),
		})
		.describe(
			"A Budget the token can reach. Its amounts are integers in minor units of `currency`.",
		),
);

type BudgetRow = Pick<
	typeof budget.$inferSelect,
	"id" | "name" | "mode" | "currency" | "timezone" | "createdAt" | "updatedAt"
>;

function toApiBudget(
	row: BudgetRow,
	role: BudgetRole,
): z.input<typeof apiV1BudgetSchema> {
	return {
		id: row.id,
		name: row.name,
		mode: row.mode,
		currency: row.currency,
		minor_unit_exponent: getMinorUnitExponent(row.currency),
		timezone: row.timezone,
		role,
		created_at: row.createdAt.toISOString(),
		updated_at: row.updatedAt.toISOString(),
	};
}

export const listBudgets = defineUserEndpoint(
	{
		method: "GET",
		path: "/budgets",
		operationId: "listBudgets",
		summary: "List Budgets",
		description:
			"Every Budget the token can reach right now: its scope intersected with the owner's current memberships.",
		tag: "Budgets",
		access: "read",
		response: dataEnvelope(z.array(apiV1BudgetSchema)),
	},
	({ db, token }) => ({
		data: new PersonalAccessTokenService(db)
			.listReachableBudgets(token)
			.map((row) => toApiBudget(row, row.role)),
	}),
);

export const getBudget = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}",
		operationId: "getBudget",
		summary: "Get a Budget",
		tag: "Budgets",
		access: "read",
		response: dataEnvelope(apiV1BudgetSchema),
	},
	({ db, budget: access }) => {
		const row = new BudgetService(db).getById(access.id);
		if (!row) throw new ApiV1Error(404, "not_found", "Budget not found");
		return { data: toApiBudget(row, access.role) };
	},
);
