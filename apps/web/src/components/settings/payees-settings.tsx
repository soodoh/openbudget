import { Link } from "@tanstack/react-router";
import { ChevronLeft, Search } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type BudgetRole, foldPayeeName } from "@/lib/contracts/common";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import { usePayeeCatalog } from "@/lib/hooks/use-payees";
import { cn } from "@/lib/utils";
import { PayeeInspector } from "./payee-inspector";
import { formatPayeeUses, PayeeRegisterLink } from "./payee-uses";

/** Settings > Payees: the searchable Payee list beside the selected Payee's Inspector. */
export function PayeesSettings({
	budgetId,
	role,
}: {
	budgetId: string;
	role: BudgetRole;
}) {
	const readOnly = role !== "owner" && role !== "editor";
	const catalog = usePayeeCatalog(budgetId);
	const [search, setSearch] = useState("");
	const [hiddenOnly, setHiddenOnly] = useState(false);
	const [selectedId, setSelectedId] = useState<string | null>(null);

	const payees = catalog.data ?? [];
	const term = foldPayeeName(search);
	const visible = payees.filter(
		({ name, isHidden }) =>
			(!hiddenOnly || isHidden) && foldPayeeName(name).includes(term),
	);
	const selected = payees.find(({ id }) => id === selectedId);

	return (
		<div className="mx-auto max-w-5xl space-y-5">
			<div className="space-y-1">
				<Link
					to="/budgets/$budgetId/settings"
					params={{ budgetId }}
					className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
				>
					<ChevronLeft aria-hidden="true" className="size-4" />
					Budget Settings
				</Link>
				<h1 className="text-2xl font-semibold">Payees</h1>
				<p className="text-sm text-muted-foreground">
					{readOnly
						? "Review the payees used in this budget. Viewers have read-only access to payees."
						: "Review and rename the payees used in this budget."}
				</p>
			</div>

			<div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_22rem]">
				<div className="space-y-3">
					<div className="flex items-center gap-2">
						<div className="relative flex-1">
							<Search
								aria-hidden="true"
								className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
							/>
							<Input
								type="search"
								aria-label="Search payees"
								placeholder="Search payees"
								value={search}
								onChange={(event) => setSearch(event.target.value)}
								className="pl-8"
							/>
						</div>
						<Button
							type="button"
							size="sm"
							variant={hiddenOnly ? "default" : "outline"}
							aria-pressed={hiddenOnly}
							onClick={() => setHiddenOnly((value) => !value)}
						>
							Hidden
						</Button>
					</div>
					{catalog.isPending ? (
						<p role="status" className="text-sm text-muted-foreground">
							Loading payees…
						</p>
					) : catalog.isError ? (
						<p role="alert" className="text-sm text-destructive">
							{catalog.error.message}
						</p>
					) : payees.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							No payees yet. Payees are added as you enter transactions.
						</p>
					) : visible.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							{!hiddenOnly
								? "No payees match your search."
								: term
									? "No hidden payees match your search."
									: "No hidden payees."}
						</p>
					) : (
						<ul aria-label="Payees" className="divide-y rounded-lg border">
							{visible.map((payee) => (
								<PayeeRow
									key={payee.id}
									payee={payee}
									selected={payee.id === selectedId}
									onSelect={() => setSelectedId(payee.id)}
								/>
							))}
						</ul>
					)}
				</div>

				{selected ? (
					<PayeeInspector payee={selected} readOnly={readOnly} />
				) : (
					<p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
						Select a payee to see its details.
					</p>
				)}
			</div>
		</div>
	);
}

function PayeeRow({
	payee,
	selected,
	onSelect,
}: {
	payee: PayeeListItem;
	selected: boolean;
	onSelect: () => void;
}) {
	const uses = formatPayeeUses(payee.references.total);
	return (
		<li
			className={cn(
				"flex items-center gap-3 px-3 py-2",
				selected && "bg-muted/60",
			)}
		>
			<button
				type="button"
				aria-pressed={selected}
				onClick={onSelect}
				className="min-w-0 flex-1 truncate text-left text-sm font-medium"
			>
				{payee.name}
			</button>
			{payee.isSystem && <Badge variant="secondary">System</Badge>}
			{payee.isHidden && <Badge variant="outline">Hidden</Badge>}
			<span className="shrink-0 text-sm text-muted-foreground">
				{payee.references.total === 0 ? (
					uses
				) : (
					<PayeeRegisterLink payee={payee} label={`${uses} of ${payee.name}`}>
						{uses}
					</PayeeRegisterLink>
				)}
			</span>
		</li>
	);
}
