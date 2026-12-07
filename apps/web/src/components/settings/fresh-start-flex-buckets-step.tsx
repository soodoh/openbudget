import { FreshStartReviewStep } from "@/components/settings/fresh-start-review-step";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	FLEX_BUCKET_LABELS,
	FLEX_BUCKETS,
	type FlexBucket,
} from "@/lib/contracts/common";
import type { FlexBucketSuggestion } from "@/lib/contracts/forecast";

/** Each suggested Category's bucket: the member's choice, else the suggestion. */
export function chosenFlexBuckets(
	suggestions: readonly FlexBucketSuggestion[],
	choices: Partial<Record<string, FlexBucket>>,
): Record<string, FlexBucket> {
	return Object.fromEntries(
		suggestions.map(({ categoryId, suggestedBucket }) => [
			categoryId,
			choices[categoryId] ?? suggestedBucket,
		]),
	);
}

/** The Zero-Based → Forecast Fresh Start review of suggested Flex Buckets. */
export function FreshStartFlexBucketsStep({
	suggestions,
	choices,
	onChoose,
	isLoading,
	error,
}: {
	suggestions: readonly FlexBucketSuggestion[];
	choices: Partial<Record<string, FlexBucket>>;
	onChoose: (categoryId: string, bucket: FlexBucket) => void;
	isLoading: boolean;
	error?: string;
}) {
	const buckets = chosenFlexBuckets(suggestions, choices);
	return (
		<FreshStartReviewStep
			title="Flex Buckets"
			description="Each expense Category gets a suggested Flex Bucket: Fixed for a monthly scheduled bill, Non-Monthly for a yearly, custom, or balance Target, and Flex for everything else. Change any before creating the budget."
			isLoading={isLoading}
			error={error}
			emptyMessage="No expense Categories carry over."
			rows={suggestions.map(({ categoryId, name, groupName }) => ({
				id: categoryId,
				label: name,
				detail: groupName,
				editor: (
					<Select
						items={FLEX_BUCKET_LABELS}
						value={buckets[categoryId]}
						onValueChange={(value) => {
							if (value) onChoose(categoryId, value);
						}}
					>
						<SelectTrigger
							aria-label={`Flex Bucket for ${name}`}
							className="w-36 shrink-0"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{FLEX_BUCKETS.map((bucket) => (
								<SelectItem key={bucket} value={bucket}>
									{FLEX_BUCKET_LABELS[bucket]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				),
			}))}
		/>
	);
}
