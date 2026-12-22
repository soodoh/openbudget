import { z } from "zod";
import { CATEGORY_GROUP_KINDS, FLEX_BUCKETS } from "@/lib/contracts/common";
import { takesFlexBucket } from "@/lib/contracts/forecast";
import { CategoryService } from "@/lib/services/category-service";
import { type LedgerDb, requireBudget } from "@/lib/services/payee-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import { dataEnvelope, defineBudgetEndpoint } from "../endpoint";

const id = z.string().min(1);
const name = z.string().trim().min(1).describe("Display name");
const hidden = z.boolean().describe("Hidden from the budget in the web app");
const sortOrder = z.int().describe("Position, ascending");

/** A PATCH body changing nothing is a client mistake; unknown keys don't count. */
const changesSomething = [
	(body: object) => Object.keys(body).length > 0,
	{ message: "send at least one field to change" },
] as const;

export const apiV1CategoryGroupSchema = apiV1Component(
	"CategoryGroup",
	z
		.object({
			id: z.string(),
			name: z.string(),
			kind: z
				.enum(CATEGORY_GROUP_KINDS)
				.describe(
					"`cc_payment` is the system group of Credit Card Payment Categories",
				),
			hidden,
			sort_order: sortOrder,
		})
		.describe("A named container of Categories"),
);

export const apiV1CategorySchema = apiV1Component(
	"Category",
	z
		.object({
			id: z.string(),
			group_id: z.string(),
			name: z.string(),
			notes: z.string().nullable(),
			hidden,
			sort_order: sortOrder.describe("Position within its group, ascending"),
			flex_bucket: z
				.enum(FLEX_BUCKETS)
				.nullable()
				.describe(
					"Set on the expense Categories of a Forecast Budget; null otherwise",
				),
			linked_account_id: z
				.string()
				.nullable()
				.describe(
					"The credit card account a Credit Card Payment Category pays off",
				),
		})
		.describe("A budget line that classifies transactions"),
);

function toApiGroup(
	group: ReturnType<CategoryService["getGroup"]>,
): z.input<typeof apiV1CategoryGroupSchema> {
	return {
		id: group.id,
		name: group.name,
		kind: group.kind,
		hidden: group.isHidden,
		sort_order: group.sortOrder,
	};
}

function toApiCategories(
	db: LedgerDb,
	budgetId: string,
	rows: ReturnType<CategoryService["listCategories"]>,
): z.input<typeof apiV1CategorySchema>[] {
	const { mode } = requireBudget(db, budgetId);
	return rows.map((row) => ({
		id: row.id,
		group_id: row.groupId,
		name: row.name,
		notes: row.notes,
		hidden: row.isHidden,
		sort_order: row.sortOrder,
		flex_bucket: takesFlexBucket(mode, row.groupKind) ? row.flexBucket : null,
		linked_account_id: row.linkedAccountId,
	}));
}

export const listCategoryGroups = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/category-groups",
		operationId: "listCategoryGroups",
		summary: "List Category Groups",
		description:
			"In budget order, hidden ones included. Supports Delta Sync with `since_revision`: only a change to a group itself lists it, not a change to its Categories.",
		tag: "Categories",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1CategoryGroupSchema),
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"category_group",
			query.since_revision,
		);
		return {
			data: new CategoryService(db)
				.listGroups(budget.id, query.since_revision)
				.map(toApiGroup),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const createCategoryGroup = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/category-groups",
		operationId: "createCategoryGroup",
		summary: "Create a Category Group",
		tag: "Categories",
		access: "write",
		successStatus: 201,
		body: z.object({
			name,
			kind: z
				.enum(CATEGORY_GROUP_KINDS)
				.exclude(["cc_payment"])
				.optional()
				.describe("Defaults to `expense`; `income` is Forecast Mode only"),
		}),
		response: dataEnvelope(apiV1CategoryGroupSchema),
		errors: { 422: "An income group in a Zero-Based Budget" },
	},
	({ db, budget, body }) => ({
		data: toApiGroup(new CategoryService(db).createGroup(budget.id, body)),
	}),
);

export const updateCategoryGroup = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/category-groups/{groupId}",
		operationId: "updateCategoryGroup",
		summary: "Update a Category Group",
		description: "Send only the fields to change.",
		tag: "Categories",
		access: "write",
		params: z.object({ budgetId: id, groupId: id }),
		body: z
			.object({ name: name.optional(), hidden: hidden.optional() })
			.refine(...changesSomething),
		response: dataEnvelope(apiV1CategoryGroupSchema),
		errors: { 404: "The Category Group doesn't exist in this Budget" },
	},
	({ db, budget, params, body }) => {
		const service = new CategoryService(db);
		service.updateGroup(budget.id, params.groupId, {
			name: body.name,
			isHidden: body.hidden,
		});
		return { data: toApiGroup(service.getGroup(budget.id, params.groupId)) };
	},
);

export const listCategories = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/categories",
		operationId: "listCategories",
		summary: "List Categories",
		description:
			"In budget order, hidden ones included; monthly amounts are on the month endpoint. Supports Delta Sync with `since_revision`: deleting a Category Group also lists its Categories in `deleted_ids`.",
		tag: "Categories",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1CategorySchema),
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"category",
			query.since_revision,
		);
		return {
			data: toApiCategories(
				db,
				budget.id,
				new CategoryService(db).listCategories(budget.id, query.since_revision),
			),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const createCategory = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/categories",
		operationId: "createCategory",
		summary: "Create a Category",
		description: "Adds the Category at the end of its group.",
		tag: "Categories",
		access: "write",
		successStatus: 201,
		body: z.object({
			group_id: id,
			name,
			flex_bucket: z
				.enum(FLEX_BUCKETS)
				.optional()
				.describe(
					"Expense Categories of a Forecast Budget only. Defaults to `flex`",
				),
		}),
		response: dataEnvelope(apiV1CategorySchema),
		errors: {
			404: "The Category Group doesn't exist in this Budget",
			422: "A `flex_bucket` on a Category that can't have one",
		},
	},
	({ db, budget, body }) => {
		const service = new CategoryService(db);
		const created = service.createCategory(budget.id, body.group_id, {
			name: body.name,
			flexBucket: body.flex_bucket,
		});
		const row = service.getCategory(budget.id, created.id);
		return { data: toApiCategories(db, budget.id, [row])[0] };
	},
);

export const updateCategory = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/categories/{categoryId}",
		operationId: "updateCategory",
		summary: "Update a Category",
		description: "Send only the fields to change.",
		tag: "Categories",
		access: "write",
		params: z.object({ budgetId: id, categoryId: id }),
		body: z
			.object({
				name: name.optional(),
				notes: z.string().nullable().optional(),
				hidden: hidden.optional(),
			})
			.refine(...changesSomething),
		response: dataEnvelope(apiV1CategorySchema),
		errors: { 404: "The Category doesn't exist in this Budget" },
	},
	({ db, budget, params, body }) => {
		const service = new CategoryService(db);
		service.updateCategory(budget.id, params.categoryId, {
			name: body.name,
			notes: body.notes,
			isHidden: body.hidden,
		});
		const row = service.getCategory(budget.id, params.categoryId);
		return { data: toApiCategories(db, budget.id, [row])[0] };
	},
);
