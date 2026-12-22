import { z } from "zod";
import {
	isSystemPayeeName,
	PAYEE_AUTO_CATEGORY_MODES,
} from "@/lib/contracts/common";
import {
	PAYEE_NAME_COLLISION,
	type PayeeNameCollisionBody,
} from "@/lib/contracts/ledger";
import { PayeeService, ServiceError } from "@/lib/services/payee-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import {
	ApiV1Error,
	changesSomething,
	dataEnvelope,
	defineBudgetEndpoint,
} from "../endpoint";

const id = z.string().min(1);
const name = z.string().trim().min(1).describe("Unique ignoring case");
const hidden = z.boolean().describe("Hidden from pickers in the web app");
const autoCategoryId = z
	.string()
	.min(1)
	.nullable()
	.describe("The Category suggested for the Payee's new transactions");
const autoCategoryMode = z
	.enum(PAYEE_AUTO_CATEGORY_MODES)
	.describe(
		"`auto_learn` updates `auto_category_id` from recent transactions, `always` keeps it (and needs one), `off` suggests nothing",
	);

export const apiV1PayeeSchema = apiV1Component(
	"Payee",
	z
		.object({
			id: z.string(),
			name: z.string(),
			auto_category_id: z
				.string()
				.nullable()
				.describe("The Category suggested for new transactions"),
			auto_category_mode: autoCategoryMode,
			hidden,
			system: z
				.boolean()
				.describe(
					"A Payee the ledger posts with itself, such as Starting Balance; it can't be renamed",
				),
		})
		.describe("A named counterparty on transactions"),
);

function toApiPayee(
	payee: ReturnType<PayeeService["getById"]>,
): z.input<typeof apiV1PayeeSchema> {
	return {
		id: payee.id,
		name: payee.name,
		auto_category_id: payee.autoCategoryId,
		auto_category_mode: payee.autoCategoryMode,
		hidden: payee.isHidden,
		system: isSystemPayeeName(payee.name),
	};
}

/** The service's name collision, with the other Payee's id in v1 naming. */
function toApiCollision(error: unknown): unknown {
	if (
		!(error instanceof ServiceError) ||
		error.details?.code !== PAYEE_NAME_COLLISION
	) {
		return error;
	}
	const { existingPayee } = error.details as Pick<
		PayeeNameCollisionBody,
		"existingPayee"
	>;
	return new ApiV1Error(409, "conflict", error.message, undefined, {
		existing_payee_id: existingPayee.id,
	});
}

export const listPayees = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/payees",
		operationId: "listPayees",
		summary: "List Payees",
		description:
			"By name, hidden ones included, unpaged. Supports Delta Sync with `since_revision`: a Payee merged into another appears in `deleted_ids`.",
		tag: "Payees",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1PayeeSchema),
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"payee",
			query.since_revision,
		);
		return {
			data: new PayeeService(db)
				.list(budget.id, undefined, query.since_revision)
				.map(toApiPayee),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const createPayee = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/payees",
		operationId: "createPayee",
		summary: "Create a Payee",
		description:
			"If a Payee already has the name, ignoring case, answers with that Payee unchanged instead of creating one.",
		tag: "Payees",
		access: "write",
		successStatus: 201,
		body: z.object({ name, auto_category_id: autoCategoryId.optional() }),
		response: dataEnvelope(apiV1PayeeSchema),
		errors: { 404: "The Category doesn't exist in this Budget" },
	},
	({ db, budget, body }) => ({
		data: toApiPayee(
			new PayeeService(db).create(
				budget.id,
				{ name: body.name, autoCategoryId: body.auto_category_id },
				budget.role,
			),
		),
	}),
);

export const updatePayee = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/payees/{payeeId}",
		operationId: "updatePayee",
		summary: "Update a Payee",
		description: "Send only the fields to change.",
		tag: "Payees",
		access: "write",
		params: z.object({ budgetId: id, payeeId: id }),
		body: z
			.object({
				name: name.optional(),
				auto_category_id: autoCategoryId.optional(),
				auto_category_mode: autoCategoryMode.optional(),
				hidden: hidden.optional(),
			})
			.refine(...changesSomething()),
		response: dataEnvelope(apiV1PayeeSchema),
		errors: {
			404: "The Payee or Category doesn't exist in this Budget",
			409: "Another Payee has the name; `existing_payee_id` identifies it",
			422: "Renaming a system Payee, taking a reserved name, or `always` without a Category",
		},
	},
	({ db, budget, params, body }) => {
		try {
			return {
				data: toApiPayee(
					new PayeeService(db).update(
						budget.id,
						params.payeeId,
						{
							name: body.name,
							autoCategoryId: body.auto_category_id,
							autoCategoryMode: body.auto_category_mode,
							isHidden: body.hidden,
						},
						budget.role,
					),
				),
			};
		} catch (error) {
			throw toApiCollision(error);
		}
	},
);
