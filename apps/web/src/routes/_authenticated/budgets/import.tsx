import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { MigrationImportWizard } from "@/components/migration/migration-import-wizard";
import { buttonVariants } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/budgets/import")({
	component: MigrationImportPage,
});

function MigrationImportPage(): React.ReactElement {
	const navigate = useNavigate();
	return (
		<div className="mx-auto max-w-3xl space-y-6">
			<Link to="/" className={buttonVariants({ variant: "ghost", size: "sm" })}>
				<ArrowLeft /> Budgets
			</Link>
			<div>
				<h1 className="text-2xl font-semibold">Import Budget</h1>
				<p className="text-sm text-muted-foreground">
					Restore a backup into a new Budget that only you own. Your existing
					Budgets are not changed.
				</p>
			</div>
			<MigrationImportWizard
				onCommitted={(budgetId) =>
					void navigate({ to: "/budgets/$budgetId", params: { budgetId } })
				}
			/>
		</div>
	);
}
