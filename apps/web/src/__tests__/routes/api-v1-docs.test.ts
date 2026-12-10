import { Validator } from "@seriousme/openapi-schema-validator";
import { describe, expect, it } from "vitest";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response> | Response;

function get(
	route: { options: { server?: { handlers?: unknown } } },
	url: string,
	params: Record<string, string> = {},
): Promise<Response> | Response {
	const handlers = route.options.server?.handlers as
		| Record<string, Handler>
		| undefined;
	if (!handlers?.GET) throw new Error("Missing GET handler");
	return handlers.GET({ request: new Request(url), params });
}

describe("/api/v1 docs", () => {
	it("serves the generated OpenAPI 3.1 document without a token", async () => {
		const { Route } = await import("@/routes/api/v1/openapi[.]json");
		const response = await get(Route, "http://localhost/api/v1/openapi.json");
		expect(response.status).toBe(200);
		const document = await response.json();
		const result = await new Validator().validate(document);
		expect(result.errors ?? []).toEqual([]);
		expect(result.valid).toBe(true);
		expect(Object.keys(document.paths)).toContain("/budgets/{budgetId}");
	});

	it("serves an explorer page whose scripts, stylesheet and spec URL resolve to served files", async () => {
		const [{ Route: page }, { Route: assets }] = await Promise.all([
			import("@/routes/api/v1/docs"),
			import("@/routes/api/v1/docs.$asset"),
		]);
		const pageUrl = "http://localhost/api/v1/docs";
		const response = await get(page, pageUrl);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toMatch(/^text\/html/);
		const html = await response.text();

		const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(
			([, ref]) => new URL(ref, pageUrl).pathname,
		);
		expect(references.sort()).toEqual([
			"/api/v1/docs/init.js",
			"/api/v1/docs/swagger-ui-bundle.js",
			"/api/v1/docs/swagger-ui.css",
		]);

		const served: Record<string, string> = {};
		for (const path of references) {
			const asset = path.split("/").pop() ?? "";
			const file = await get(assets, `http://localhost${path}`, { asset });
			expect(file.status, path).toBe(200);
			served[asset] = await file.text();
		}
		expect(served["swagger-ui-bundle.js"]).toContain("SwaggerUIBundle");
		// Vitest blanks CSS imports; `bun run test:smoke` checks the built file.
		const specUrl = /url:\s*"([^"]+)"/.exec(served["init.js"])?.[1] ?? "";
		expect(new URL(specUrl, pageUrl).pathname).toBe("/api/v1/openapi.json");

		// With a trailing slash the relative URLs would miss, so the page sends
		// the browser to the slashless URL, keeping any proxy prefix.
		for (const slashed of [
			"http://localhost/api/v1/docs/",
			"http://localhost/budget/api/v1/docs/",
		]) {
			const redirect = await get(page, slashed);
			expect(redirect.status).toBe(308);
			expect(
				new URL(redirect.headers.get("location") ?? "", slashed).href,
			).toBe(slashed.slice(0, -1));
		}

		const missing = await get(assets, "http://localhost/api/v1/docs/x", {
			asset: "constructor",
		});
		expect(missing.status).toBe(404);
	});
});
