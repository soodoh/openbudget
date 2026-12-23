import { Validator } from "@seriousme/openapi-schema-validator";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { dataEnvelope, defineBudgetEndpoint } from "@/lib/api-v1/endpoint";
import { buildOpenApiDocument } from "@/lib/api-v1/openapi";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";

// biome-ignore lint/suspicious/noExplicitAny: walking an arbitrary JSON document
type Json = Record<string, any>;

async function expectValidOpenApi31(document: unknown) {
	const validator = new Validator();
	const result = await validator.validate(
		document as Parameters<Validator["validate"]>[0],
	);
	expect(result.errors ?? []).toEqual([]);
	expect(result.valid).toBe(true);
	expect(validator.version).toBe("3.1");
}

describe("/api/v1 OpenAPI document", () => {
	it("is a valid OpenAPI 3.1 document describing the registered endpoints", async () => {
		const document = buildOpenApiDocument(API_V1_ENDPOINTS) as Json;
		await expectValidOpenApi31(document);

		expect(document.openapi).toMatch(/^3\.1\./);
		expect(Object.keys(document.paths).sort()).toEqual([
			"/budgets",
			"/budgets/{budgetId}",
			"/budgets/{budgetId}/accounts",
			"/budgets/{budgetId}/accounts/{accountId}",
			"/budgets/{budgetId}/accounts/{accountId}/balance-snapshots",
			"/budgets/{budgetId}/categories",
			"/budgets/{budgetId}/categories/{categoryId}",
			"/budgets/{budgetId}/category-groups",
			"/budgets/{budgetId}/category-groups/{groupId}",
			"/budgets/{budgetId}/goals",
			"/budgets/{budgetId}/goals/{goalId}",
			"/budgets/{budgetId}/months/{month}",
			"/budgets/{budgetId}/payees",
			"/budgets/{budgetId}/payees/{payeeId}",
			"/budgets/{budgetId}/reports/cash-flow",
			"/budgets/{budgetId}/reports/income-expense",
			"/budgets/{budgetId}/reports/net-worth",
			"/budgets/{budgetId}/reports/spending",
			"/budgets/{budgetId}/scheduled-transactions",
			"/budgets/{budgetId}/scheduled-transactions/{scheduledTransactionId}",
			"/budgets/{budgetId}/tags",
			"/budgets/{budgetId}/tags/{tagId}",
			"/budgets/{budgetId}/targets",
			"/budgets/{budgetId}/targets/{targetId}",
			"/budgets/{budgetId}/transactions",
			"/budgets/{budgetId}/transactions/{transactionId}",
			"/user",
		]);
		// Cross-mode refusals are documented on the planning writes.
		for (const operation of [
			document.paths["/budgets/{budgetId}/months/{month}"].patch,
			document.paths["/budgets/{budgetId}/targets"].post,
			document.paths["/budgets/{budgetId}/goals"].post,
		]) {
			expect(operation.responses["422"]).toBeDefined();
		}
		expect(document.servers).toEqual([{ url: "/api/v1" }]);
		expect(document.security).toEqual([{ bearerAuth: [] }]);
		expect(document.components.securitySchemes.bearerAuth).toMatchObject({
			type: "http",
			scheme: "bearer",
		});

		const getBudget = document.paths["/budgets/{budgetId}"].get;
		expect(getBudget.operationId).toBe("getBudget");
		expect(getBudget.parameters).toEqual([
			{
				name: "budgetId",
				in: "path",
				required: true,
				schema: { type: "string", minLength: 1 },
			},
		]);
		expect(
			getBudget.responses["200"].content["application/json"].schema,
		).toEqual({
			type: "object",
			properties: { data: { $ref: "#/components/schemas/Budget" } },
			required: ["data"],
			additionalProperties: false,
		});
		expect(
			getBudget.responses["404"].content["application/json"].schema,
		).toEqual({ $ref: "#/components/schemas/Error" });

		// Errors a handler throws itself are documented beside the guards' ones.
		const getUser = document.paths["/user"].get;
		expect(Object.keys(getUser.responses).sort()).toEqual([
			"200",
			"401",
			"404",
			"429",
		]);
		expect(getUser.responses["404"]).toMatchObject({
			description: expect.stringMatching(/no longer exists/),
			content: {
				"application/json": {
					schema: { $ref: "#/components/schemas/Error" },
				},
			},
		});

		const budget = document.components.schemas.Budget;
		expect(budget.required).toEqual(
			expect.arrayContaining(["currency", "minor_unit_exponent"]),
		);
		expect(budget.properties.minor_unit_exponent).toMatchObject({
			type: "integer",
			minimum: 0,
			maximum: 3,
		});
		expect(JSON.stringify(document)).not.toMatch(/\$defs|__shared|\$schema/);
	});

	it("documents both Goal variants by kind", () => {
		const document = buildOpenApiDocument(API_V1_ENDPOINTS) as Json;
		const { Goal } = document.components.schemas;
		expect(Goal.oneOf).toEqual([
			{ $ref: "#/components/schemas/SaveUpGoal" },
			{ $ref: "#/components/schemas/PayDownGoal" },
		]);
		const create = document.paths["/budgets/{budgetId}/goals"].post;
		const body = create.requestBody.content["application/json"].schema;
		expect(
			body.oneOf.map((variant: Json) => variant.properties.kind.const),
		).toEqual(["save_up", "pay_down"]);
	});

	it("documents the 422 a Scheduled Transaction write can answer", () => {
		const document = buildOpenApiDocument(API_V1_ENDPOINTS) as Json;
		const paths = document.paths;
		const collection = paths["/budgets/{budgetId}/scheduled-transactions"];
		const item =
			paths[
				"/budgets/{budgetId}/scheduled-transactions/{scheduledTransactionId}"
			];
		expect(collection.post.responses["422"]).toBeDefined();
		expect(item.patch.responses["422"]).toBeDefined();
	});

	it("states the 60-month limit on every report's end_month parameter", () => {
		const document = buildOpenApiDocument(API_V1_ENDPOINTS) as Json;
		for (const report of ["spending", "income-expense", "net-worth"]) {
			const parameters = document.paths[`/budgets/{budgetId}/reports/${report}`]
				.get.parameters as Json[];
			const endMonth = parameters.find((p) => p.name === "end_month");
			expect(endMonth?.schema.description, report).toMatch(/60 months/);
		}
	});

	it("documents the companion batch request and response beside the single create", async () => {
		const document = buildOpenApiDocument(API_V1_ENDPOINTS) as Json;
		await expectValidOpenApi31(document);
		const create = document.paths["/budgets/{budgetId}/transactions"].post;

		const [batch, single] =
			create.requestBody.content["application/json"].schema.anyOf;
		expect(batch.required).toEqual(["transactions"]);
		expect(batch.properties.transactions).toMatchObject({
			type: "array",
			maxItems: 500,
			items: {
				type: "object",
				required: expect.arrayContaining(["account_id", "date", "amount"]),
			},
		});
		expect(batch.properties.transactions.items.properties).toHaveProperty(
			"import_id",
		);
		expect(single.properties).toHaveProperty("import_id");
		expect(single.properties).toHaveProperty("apply_rules");

		expect(
			create.responses["201"].content["application/json"].schema.anyOf,
		).toContainEqual({ $ref: "#/components/schemas/TransactionBatchResult" });
		const result = document.components.schemas.TransactionBatchResult;
		expect(result.required).toEqual(["created", "duplicates", "errors"]);
		expect(result.properties.errors.items.required).toEqual([
			"index",
			"import_id",
			"code",
			"message",
		]);
		expect(Object.keys(create.responses)).toEqual(
			expect.arrayContaining(["409", "422"]),
		);
	});

	it("lists a newly registered endpoint with its request and response schemas", async () => {
		const createNote = defineBudgetEndpoint(
			{
				method: "POST",
				path: "/budgets/{budgetId}/notes",
				operationId: "createNote",
				summary: "Create a note",
				tag: "Notes",
				access: "write",
				query: z.object({
					dry_run: z.enum(["true", "false"]).optional(),
					tag: z.string(),
				}),
				body: z.object({ text: z.string().min(1).default("hi") }),
				response: dataEnvelope(z.object({ id: z.string() })),
				successStatus: 201,
			},
			() => ({ data: { id: "n" } }),
		);
		const document = buildOpenApiDocument([
			...API_V1_ENDPOINTS,
			createNote,
		]) as Json;
		await expectValidOpenApi31(document);

		const operation = document.paths["/budgets/{budgetId}/notes"].post;
		expect(operation.tags).toEqual(["Notes"]);
		expect(operation.parameters).toEqual([
			expect.objectContaining({ name: "budgetId", in: "path", required: true }),
			{
				name: "dry_run",
				in: "query",
				required: false,
				schema: { type: "string", enum: ["true", "false"] },
			},
			{ name: "tag", in: "query", required: true, schema: { type: "string" } },
		]);
		// Request bodies describe what the client may send: unknown keys are
		// ignored rather than refused, and defaulted fields are optional.
		expect(operation.requestBody).toEqual({
			required: true,
			content: {
				"application/json": {
					schema: {
						type: "object",
						properties: {
							text: { type: "string", minLength: 1, default: "hi" },
						},
					},
				},
			},
		});
		expect(Object.keys(operation.responses)).toEqual(
			expect.arrayContaining(["201", "400", "401", "403", "404", "429"]),
		);
		expect(operation.description).toMatch(/read_write/);
	});
});
