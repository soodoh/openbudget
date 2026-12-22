import type { BudgetRole } from "@/lib/contracts/common";
import { cn } from "@/lib/utils";

const ANYONE_VALUE = "";

/** Who can act as a Reviewer: Owner and Editor members. */
export function eligibleReviewers<T extends { role: BudgetRole }>(
	members: readonly T[],
): T[] {
	return members.filter((member) => member.role !== "viewer");
}

/** Select picking a Reviewer (`null` = Anyone) from eligible members. */
export function ReviewerSelect({
	id,
	label,
	members,
	value,
	onChange,
	disabled,
	className,
}: {
	id?: string;
	label: string;
	members: readonly { userId: string; name: string }[];
	value: string | null;
	onChange: (reviewerId: string | null) => void;
	disabled?: boolean;
	className?: string;
}) {
	return (
		<select
			id={id}
			aria-label={label}
			className={cn(
				"h-8 rounded-lg border bg-background px-2 text-sm",
				className,
			)}
			value={value ?? ANYONE_VALUE}
			disabled={disabled}
			onChange={(event) => onChange(event.target.value || null)}
		>
			<option value={ANYONE_VALUE}>Anyone</option>
			{members.map((member) => (
				<option key={member.userId} value={member.userId}>
					{member.name}
				</option>
			))}
		</select>
	);
}
