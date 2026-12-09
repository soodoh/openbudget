import { createFileRoute } from "@tanstack/react-router";

// Relative URLs resolve from `/api/v1/docs`, so the page works under any
// path prefix a reverse proxy adds.
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenBudget API v1</title>
<link rel="stylesheet" href="docs/swagger-ui.css">
</head>
<body>
<div id="swagger-ui"></div>
<script src="docs/swagger-ui-bundle.js"></script>
<script src="docs/init.js"></script>
</body>
</html>
`;

/** The interactive explorer for `/api/v1/openapi.json`. */
export const Route = createFileRoute("/api/v1/docs")({
	server: {
		handlers: {
			GET: () =>
				new Response(PAGE, {
					headers: {
						"Content-Type": "text/html; charset=utf-8",
						"X-Content-Type-Options": "nosniff",
					},
				}),
		},
	},
});
