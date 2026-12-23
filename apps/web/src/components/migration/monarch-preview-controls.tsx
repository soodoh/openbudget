import { AccountTypeSelect } from "@/components/account-type-select";
import { FlexBucketSelect } from "@/components/flex-bucket-select";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { CATEGORY_GROUP_KIND_LABELS } from "@/lib/contracts/common";
import {
	canHoldForecastPlanned,
	isForecastExpenseGroup,
	PLANNING_GROUP_KINDS,
	type PlanningGroupKind,
} from "@/lib/contracts/forecast";
import type {
	MigrationPreviewAccount,
	MigrationPreviewCategoryGroup,
	MonarchImportOverrides,
} from "@/lib/contracts/migration";

/** The classification overrides, defaults spelled out. */
export type MonarchClassification = Required<
	Omit<MonarchImportOverrides, "currentBalances">
>;

/**
 * Shows the user's choices at once, before the re-staged preview arrives. The
 * controls stay enabled meanwhile, so they keep focus.
 */
export interface MonarchClassificationControl {
	value: MonarchClassification;
	onChange: (change: Partial<MonarchClassification>) => void;
	disabled: boolean;
}

/** Classifies one discovered Monarch account. */
export function MonarchAccountType({
	account,
	control,
}: {
	account: MigrationPreviewAccount;
	control: MonarchClassificationControl;
}) {
	const { accountTypes } = control.value;
	return (
		<AccountTypeSelect
			aria-label={`Account type for ${account.name}`}
			className="w-40"
			value={accountTypes[account.ref] ?? account.type}
			disabled={control.disabled}
			onChange={(type) =>
				control.onChange({
					accountTypes: { ...accountTypes, [account.ref]: type },
				})
			}
		/>
	);
}

function GroupKindSelect({
	groupName,
	value,
	onChange,
	disabled,
}: {
	groupName: string;
	value: PlanningGroupKind;
	onChange: (kind: PlanningGroupKind) => void;
	disabled: boolean;
}) {
	return (
		<Select
			items={CATEGORY_GROUP_KIND_LABELS}
			value={value}
			disabled={disabled}
			onValueChange={(next) => {
				if (next) onChange(next);
			}}
		>
			<SelectTrigger
				aria-label={`Income or Expense for ${groupName}`}
				className="w-28 shrink-0"
			>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{PLANNING_GROUP_KINDS.map((kind) => (
					<SelectItem key={kind} value={kind}>
						{CATEGORY_GROUP_KIND_LABELS[kind]}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/**
 * One **Category Group** of a Forecast Mode Monarch preview: its Income or
 * Expense kind and, for an expense group, each Category's **Flex Bucket**.
 */
export function MonarchCategoryGroup({
	group,
	control,
}: {
	group: MigrationPreviewCategoryGroup;
	control: MonarchClassificationControl;
}) {
	const { groupKinds, flexBuckets } = control.value;
	const kind = groupKinds[group.ref] ?? group.kind;
	return (
		<>
			<div className="flex flex-wrap items-center gap-2 text-sm font-medium">
				<span className="min-w-0 break-words">{group.name}</span>
				{canHoldForecastPlanned(kind) && (
					<GroupKindSelect
						groupName={group.name}
						value={kind}
						disabled={control.disabled}
						onChange={(next) =>
							control.onChange({
								groupKinds: { ...groupKinds, [group.ref]: next },
							})
						}
					/>
				)}
			</div>
			<ul
				className="divide-y border-l pl-3 text-sm"
				aria-label={`Categories in ${group.name}`}
			>
				{group.categories.map((cat) => (
					<li
						key={cat.ref}
						className="flex min-h-10 items-center justify-between gap-3 py-1"
					>
						<span className="min-w-0 break-words">{cat.name}</span>
						{isForecastExpenseGroup(kind) && (
							<FlexBucketSelect
								label={`Flex Bucket for ${cat.name} in ${group.name}`}
								value={flexBuckets[cat.ref] ?? cat.flexBucket}
								disabled={control.disabled}
								onChange={(bucket) =>
									control.onChange({
										flexBuckets: { ...flexBuckets, [cat.ref]: bucket },
									})
								}
							/>
						)}
					</li>
				))}
			</ul>
		</>
	);
}
