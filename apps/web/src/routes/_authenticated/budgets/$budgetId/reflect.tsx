import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/reflect",
)({
	component: ReflectReportsPage,
});

function ReflectReportsPage(): React.ReactElement {
	return (
		<div className="p-4">
			<h2 className="text-xl font-semibold">Reflect</h2>
		</div>
	);
}
