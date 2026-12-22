import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** One reviewed item: what it is, and any control that changes its value. */
export interface FreshStartReviewRow {
	id: string;
	label: string;
	/** Secondary context, such as the Category Group. */
	detail?: string;
	/** The row's control, with its own accessible name; none on a summary row. */
	editor?: ReactNode;
}

/**
 * A Fresh Start review step: a titled list of rows the member checks and edits
 * before confirming, with an optional action that changes every row at once.
 * The Fresh Start form owns navigation between steps and the submit.
 */
export function FreshStartReviewStep({
	title,
	description,
	rows,
	bulkAction,
	isLoading = false,
	error,
	emptyMessage,
}: {
	title: string;
	description: string;
	rows: readonly FreshStartReviewRow[];
	bulkAction?: { label: string; onClick: () => void };
	isLoading?: boolean;
	error?: string;
	emptyMessage: string;
}) {
	return (
		<section aria-label={title} className="space-y-3">
			<div className="flex items-start justify-between gap-3">
				<div className="space-y-1">
					<h3 className="text-sm font-medium">{title}</h3>
					<p className="text-xs text-muted-foreground">{description}</p>
				</div>
				{bulkAction && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={isLoading || rows.length === 0}
						onClick={bulkAction.onClick}
					>
						{bulkAction.label}
					</Button>
				)}
			</div>
			{isLoading ? (
				<p className="text-sm text-muted-foreground">Loading…</p>
			) : error ? (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			) : rows.length === 0 ? (
				<p className="text-sm text-muted-foreground">{emptyMessage}</p>
			) : (
				<ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
					{rows.map((row) => (
						<li
							key={row.id}
							className="flex items-center justify-between gap-3 px-3 py-2"
						>
							<div className="min-w-0">
								<p className="truncate text-sm">{row.label}</p>
								{row.detail && (
									<p className="truncate text-xs text-muted-foreground">
										{row.detail}
									</p>
								)}
							</div>
							{row.editor}
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
