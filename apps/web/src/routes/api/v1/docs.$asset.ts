import { createFileRoute } from "@tanstack/react-router";

const INIT = `window.ui = SwaggerUIBundle({
	url: "openapi.json",
	dom_id: "#swagger-ui",
	deepLinking: true,
	persistAuthorization: false,
});
`;

/** Swagger UI's files, bundled from `swagger-ui-dist` so docs work offline. */
const ASSETS: Record<string, { type: string; load: () => Promise<string> }> = {
	"swagger-ui.css": {
		type: "text/css; charset=utf-8",
		load: async () =>
			(await import("swagger-ui-dist/swagger-ui.css?raw")).default,
	},
	"swagger-ui-bundle.js": {
		type: "text/javascript; charset=utf-8",
		load: async () =>
			(await import("swagger-ui-dist/swagger-ui-bundle.js?raw")).default,
	},
	"init.js": {
		type: "text/javascript; charset=utf-8",
		load: async () => INIT,
	},
};

export const Route = createFileRoute("/api/v1/docs/$asset")({
	server: {
		handlers: {
			GET: async ({ params }) => {
				const asset = Object.hasOwn(ASSETS, params.asset)
					? ASSETS[params.asset]
					: undefined;
				if (!asset) return new Response("Not found", { status: 404 });
				return new Response(await asset.load(), {
					headers: {
						"Content-Type": asset.type,
						"Cache-Control": "public, max-age=3600",
						"X-Content-Type-Options": "nosniff",
					},
				});
			},
		},
	},
});
