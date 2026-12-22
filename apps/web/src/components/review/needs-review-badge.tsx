import { Flag } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { REVIEW_STATUS_LABELS } from "@/lib/contracts/common";
import { useDifferentiateWithoutColor } from "@/lib/differentiate-without-color";

export function NeedsReviewBadge({ transactionId }: { transactionId: string }) {
	const differentiateWithoutColor = useDifferentiateWithoutColor();
	return (
		<Badge
			variant="secondary"
			data-testid={`review-status-badge-${transactionId}`}
			className="h-5 border-amber-500/30 bg-amber-500/15 px-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300"
		>
			{differentiateWithoutColor && <Flag aria-hidden="true" />}
			{REVIEW_STATUS_LABELS.needs_review}
		</Badge>
	);
}
