import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import {
	RULE_MEMO_MODE_LABELS,
	RULE_MEMO_MODES,
	type RuleMemoMode,
	TRANSACTION_HIDE_ACTION_LABELS,
	TRANSACTION_UNHIDE_ACTION_LABELS,
} from "@/lib/contracts/common";
import type {
	RuleActions,
	RuleClassification,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import type { RuleNames } from "@/lib/transaction-rule-summary";
import { AutoSplitEditor, newAutoSplit } from "./auto-split-editor";
import { IdListPicker, selectClass } from "./rule-editor-fields";

const LEAVE = "";
/** Select value for Member Attribution "Shared" (the action sets `userId: null`). */
const SHARED = "__shared__";

function ActionRow({
	label,
	htmlFor,
	children,
}: {
	label: string;
	htmlFor?: string;
	children: ReactNode;
}) {
	return (
		<div className="grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-2">
			<label htmlFor={htmlFor} className="text-xs font-medium">
				{label}
			</label>
			<div className="flex min-w-0 flex-wrap items-center gap-1.5">
				{children}
			</div>
		</div>
	);
}

/**
 * The THEN half of the rule editor. Hide wording follows the Budget Mode:
 * reports only in Zero-Based, budget and reports in Forecast.
 */
export function RuleActionsEditor({
	actions,
	conditions,
	names,
	readOnly,
	onChange,
}: {
	actions: RuleActions;
	/** The IF half, which Auto-Split validation checks Amount guards against. */
	conditions: readonly RuleCondition[];
	names: RuleNames;
	readOnly: boolean;
	onChange: (actions: RuleActions) => void;
}) {
	const patch = (next: Partial<RuleActions>) =>
		onChange({ ...actions, ...next });
	const classification = actions.classification;
	const review = actions.setReviewStatus;

	return (
		<section aria-labelledby="rule-then" className="space-y-2.5">
			<h3
				id="rule-then"
				className="text-xs font-semibold tracking-wide text-emerald-700 uppercase dark:text-emerald-300"
			>
				Then apply actions
			</h3>

			<ActionRow label="Set Payee" htmlFor="rule-set-payee">
				<select
					id="rule-set-payee"
					value={
						actions.setPayeeId ??
						(actions.setPayeeName ? `name:${actions.setPayeeName}` : LEAVE)
					}
					disabled={readOnly}
					onChange={(event) => {
						const value = event.target.value;
						const { setPayeeId: _id, setPayeeName: _name, ...rest } = actions;
						onChange(
							value === LEAVE
								? rest
								: value.startsWith("name:")
									? { ...rest, setPayeeName: value.slice(5) }
									: { ...rest, setPayeeId: value },
						);
					}}
					className={selectClass}
				>
					<option value={LEAVE}>Leave unchanged</option>
					{actions.setPayeeName && (
						<option value={`name:${actions.setPayeeName}`}>
							{actions.setPayeeName} (new Payee)
						</option>
					)}
					{[...names.payees].map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			</ActionRow>

			<ActionRow label="Set Category" htmlFor="rule-set-category">
				<select
					id="rule-set-category"
					value={
						classification.type === "setCategory"
							? classification.categoryId
							: classification.type === "unchanged"
								? LEAVE
								: classification.type
					}
					disabled={readOnly || classification.type === "convertToTransfer"}
					onChange={(event) =>
						patch({
							classification:
								event.target.value === LEAVE
									? { type: "unchanged" }
									: event.target.value === "autoSplit"
										? newAutoSplit()
										: { type: "setCategory", categoryId: event.target.value },
						})
					}
					className={selectClass}
				>
					<option value={LEAVE}>Leave unchanged</option>
					<option value="autoSplit">Auto-Split</option>
					{classification.type === "convertToTransfer" && (
						<option value="convertToTransfer">Convert to Transfer</option>
					)}
					{[...names.categories].map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			</ActionRow>

			{classification.type === "autoSplit" && (
				<AutoSplitEditor
					split={classification}
					conditions={conditions}
					names={names}
					readOnly={readOnly}
					onChange={(split) => patch({ classification: split })}
				/>
			)}

			<RuleTransferAction
				classification={classification}
				names={names}
				readOnly={readOnly}
				onChange={(next) => patch({ classification: next })}
			/>

			<ActionRow label="Add Tags">
				<IdListPicker
					label="Add Tags"
					options={names.tags}
					selected={actions.addTagIds}
					readOnly={readOnly}
					onChange={(addTagIds) => patch({ addTagIds })}
				/>
			</ActionRow>
			<ActionRow label="Remove Tags">
				<IdListPicker
					label="Remove Tags"
					options={names.tags}
					selected={actions.removeTagIds}
					readOnly={readOnly}
					onChange={(removeTagIds) => patch({ removeTagIds })}
				/>
			</ActionRow>

			<ActionRow label="Memo" htmlFor="rule-memo-mode">
				<select
					id="rule-memo-mode"
					value={actions.setMemo?.mode ?? LEAVE}
					disabled={readOnly}
					onChange={(event) => {
						const mode = event.target.value as RuleMemoMode | typeof LEAVE;
						const { setMemo, ...rest } = actions;
						onChange(
							mode === LEAVE
								? rest
								: { ...rest, setMemo: { mode, text: setMemo?.text ?? "" } },
						);
					}}
					className={selectClass}
				>
					<option value={LEAVE}>Leave unchanged</option>
					{RULE_MEMO_MODES.map((mode) => (
						<option key={mode} value={mode}>
							{RULE_MEMO_MODE_LABELS[mode]}
						</option>
					))}
				</select>
				{actions.setMemo && (
					<Input
						aria-label="Memo text"
						value={actions.setMemo.text}
						readOnly={readOnly}
						onChange={(event) =>
							patch({
								setMemo: {
									mode: actions.setMemo?.mode ?? "replace",
									text: event.target.value,
								},
							})
						}
						className="h-8 min-w-40 flex-1 text-xs"
					/>
				)}
			</ActionRow>

			<ActionRow label="Visibility" htmlFor="rule-visibility">
				<select
					id="rule-visibility"
					value={
						actions.setHidden === undefined
							? LEAVE
							: actions.setHidden
								? "hide"
								: "unhide"
					}
					disabled={readOnly}
					onChange={(event) => {
						const { setHidden: _hidden, ...rest } = actions;
						onChange(
							event.target.value === LEAVE
								? rest
								: { ...rest, setHidden: event.target.value === "hide" },
						);
					}}
					className={selectClass}
				>
					<option value={LEAVE}>Leave unchanged</option>
					<option value="hide">
						{TRANSACTION_HIDE_ACTION_LABELS[names.mode]}
					</option>
					<option value="unhide">
						{TRANSACTION_UNHIDE_ACTION_LABELS[names.mode]}
					</option>
				</select>
			</ActionRow>

			{(names.members.size > 1 || actions.setMemberAttribution) && (
				<ActionRow label="Member Attribution" htmlFor="rule-attribution">
					<select
						id="rule-attribution"
						value={
							actions.setMemberAttribution === undefined
								? LEAVE
								: (actions.setMemberAttribution.userId ?? SHARED)
						}
						disabled={readOnly}
						onChange={(event) => {
							const { setMemberAttribution: _attribution, ...rest } = actions;
							const value = event.target.value;
							onChange(
								value === LEAVE
									? rest
									: {
											...rest,
											setMemberAttribution: {
												userId: value === SHARED ? null : value,
											},
										},
							);
						}}
						className={selectClass}
					>
						<option value={LEAVE}>Leave unchanged</option>
						<option value={SHARED}>Shared</option>
						{[...names.members].map(([id, name]) => (
							<option key={id} value={id}>
								{name}
							</option>
						))}
					</select>
				</ActionRow>
			)}

			<ActionRow label="Review" htmlFor="rule-review">
				<select
					id="rule-review"
					value={review?.status ?? LEAVE}
					disabled={readOnly}
					onChange={(event) => {
						const { setReviewStatus: _review, ...rest } = actions;
						const status = event.target.value;
						onChange(
							status === "needs_review"
								? {
										...rest,
										setReviewStatus: { status, reviewerId: null },
									}
								: status === "reviewed"
									? { ...rest, setReviewStatus: { status } }
									: rest,
						);
					}}
					className={selectClass}
				>
					<option value={LEAVE}>Leave unchanged</option>
					<option value="needs_review">Needs Review</option>
					<option value="reviewed">Mark Reviewed</option>
				</select>
				{review?.status === "needs_review" && (
					<select
						aria-label="Reviewer"
						value={review.reviewerId ?? LEAVE}
						disabled={readOnly}
						onChange={(event) =>
							patch({
								setReviewStatus: {
									status: "needs_review",
									reviewerId: event.target.value || null,
								},
							})
						}
						className={selectClass}
					>
						<option value={LEAVE}>Anyone</option>
						{[...(names.reviewers ?? names.members)].map(([id, name]) => (
							<option key={id} value={id}>
								{name}
							</option>
						))}
					</select>
				)}
			</ActionRow>
		</section>
	);
}

/**
 * Convert to Transfer's target Account. Choosing one replaces any Set Category
 * or Auto-Split on the rule, since a rule classifies a row only one way.
 */
function RuleTransferAction({
	classification,
	names,
	readOnly,
	onChange,
}: {
	classification: RuleClassification;
	names: RuleNames;
	readOnly: boolean;
	onChange: (classification: RuleClassification) => void;
}) {
	return (
		<ActionRow label="Convert to Transfer" htmlFor="rule-transfer-target">
			<select
				id="rule-transfer-target"
				value={
					classification.type === "convertToTransfer"
						? classification.targetAccountId
						: LEAVE
				}
				disabled={readOnly}
				onChange={(event) => {
					const targetAccountId = event.target.value;
					if (targetAccountId !== LEAVE) {
						onChange({ type: "convertToTransfer", targetAccountId });
					} else if (classification.type === "convertToTransfer") {
						onChange({ type: "unchanged" });
					}
				}}
				className={selectClass}
			>
				<option value={LEAVE}>Don't convert</option>
				{[...names.accounts].map(([id, name]) => (
					<option key={id} value={id}>
						{name}
					</option>
				))}
			</select>
		</ActionRow>
	);
}
