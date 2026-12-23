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

/** Picks the **Flex Bucket** of one expense Category. */
export function FlexBucketSelect({
	label,
	value,
	onChange,
	disabled,
}: {
	label: string;
	value: FlexBucket;
	onChange: (bucket: FlexBucket) => void;
	disabled?: boolean;
}) {
	return (
		<Select
			items={FLEX_BUCKET_LABELS}
			value={value}
			disabled={disabled}
			onValueChange={(next) => {
				if (next) onChange(next);
			}}
		>
			<SelectTrigger aria-label={label} className="w-36 shrink-0">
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
	);
}
