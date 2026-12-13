import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/reflect",
)({
	beforeLoad: ({ params }) => {
		throw redirect({
			to: "/budgets/$budgetId/reports",
			params,
			replace: true,
		});
	},
});
