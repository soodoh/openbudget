import { z } from "zod";
import { TAG_COLORS } from "@/lib/contracts/common";
import { TagService } from "@/lib/services/tag-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import {
	changesSomething,
	dataEnvelope,
	defineBudgetEndpoint,
} from "../endpoint";

const id = z.string().min(1);
const name = z.string().trim().min(1).max(50).describe("Unique ignoring case");
const color = z.enum(TAG_COLORS);
const archived = z.boolean().describe("Retired from pickers in the web app");
const sortOrder = z.int().min(0).describe("Position, ascending");

export const apiV1TagSchema = apiV1Component(
	"Tag",
	z
		.object({
			id: z.string(),
			name: z.string(),
			color,
			archived,
			sort_order: sortOrder,
		})
		.describe("A colored label on transactions and Scheduled Transactions"),
);

function toApiTag(
	tag: ReturnType<TagService["getById"]>,
): z.input<typeof apiV1TagSchema> {
	return {
		id: tag.id,
		name: tag.name,
		color: tag.color,
		archived: tag.isArchived,
		sort_order: tag.sortOrder,
	};
}

export const listTags = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/tags",
		operationId: "listTags",
		summary: "List Tags",
		description:
			"In tag order, archived ones included. Supports Delta Sync with `since_revision`: tagging a transaction changes the transaction, not the Tag.",
		tag: "Tags",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1TagSchema),
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"tag",
			query.since_revision,
		);
		return {
			data: new TagService(db)
				.list(budget.id, { changedAfterRevision: query.since_revision })
				.map(toApiTag),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const createTag = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/tags",
		operationId: "createTag",
		summary: "Create a Tag",
		tag: "Tags",
		access: "write",
		successStatus: 201,
		body: z.object({
			name,
			color: color.optional().describe("Defaults to `slate`"),
		}),
		response: dataEnvelope(apiV1TagSchema),
		errors: { 409: "Another Tag has the name" },
	},
	({ db, budget, body }) => ({
		data: toApiTag(new TagService(db).create(budget.id, body, budget.role)),
	}),
);

export const updateTag = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/tags/{tagId}",
		operationId: "updateTag",
		summary: "Update a Tag",
		description: "Send only the fields to change.",
		tag: "Tags",
		access: "write",
		params: z.object({ budgetId: id, tagId: id }),
		body: z
			.object({
				name: name.optional(),
				color: color.optional(),
				archived: archived.optional(),
				sort_order: sortOrder.optional(),
			})
			.refine(...changesSomething()),
		response: dataEnvelope(apiV1TagSchema),
		errors: {
			404: "The Tag doesn't exist in this Budget",
			409: "Another Tag has the name",
		},
	},
	({ db, budget, params, body }) => ({
		data: toApiTag(
			new TagService(db).update(
				budget.id,
				params.tagId,
				{
					name: body.name,
					color: body.color,
					isArchived: body.archived,
					sortOrder: body.sort_order,
				},
				budget.role,
			),
		),
	}),
);
