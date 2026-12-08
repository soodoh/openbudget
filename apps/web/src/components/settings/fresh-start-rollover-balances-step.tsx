import { MoneyInput } from "@/components/money-input";
import { FreshStartReviewStep } from "@/components/settings/fresh-start-review-step";
import { Input } from "@/components/ui/input";
import type { Minor } from "@/lib/contracts/common";
import {
	type FreshStartRolloverBalance,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";

/**
 * Each carried Rollover's starting balance, keyed by source target: the
 * member's choice, else $0.
 */
export function chosenRolloverBalances(
	balances: readonly FreshStartRolloverBalance[],
	choices: Partial<Record<string, Minor>>,
): Record<string, Minor> {
	return balancesByTarget(balances, (_, key) => choices[key] ?? 0);
}

/** Each carried Rollover's current balance, keyed by source target. */
export function currentRolloverBalances(
	balances: readonly FreshStartRolloverBalance[],
): Record<string, Minor> {
	return balancesByTarget(balances, ({ currentBalance }) => currentBalance);
}

function balancesByTarget(
	balances: readonly FreshStartRolloverBalance[],
	pick: (balance: FreshStartRolloverBalance, key: string) => Minor,
): Record<string, Minor> {
	return Object.fromEntries(
		balances.map((balance) => {
			const key = forecastPlanTargetKey(balance.target);
			return [key, pick(balance, key)];
		}),
	);
}

/**
 * The Forecast → Forecast Fresh Start review of starting **Rollover**
 * balances: one signed amount per carried Rollover, $0 unless changed.
 */
export function FreshStartRolloverBalancesStep({
	balances,
	choices,
	onChoose,
	onUseCurrent,
	currency,
	isLoading,
	error,
}: {
	balances: readonly FreshStartRolloverBalance[];
	choices: Partial<Record<string, Minor>>;
	onChoose: (key: string, balance: Minor) => void;
	onUseCurrent: () => void;
	currency: string;
	isLoading: boolean;
	error?: string;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const chosen = chosenRolloverBalances(balances, choices);
	return (
		<FreshStartReviewStep
			title="Rollover balances"
			description="Each Rollover restarts in the new budget's first month. Choose the balance it carries in; it starts at $0 unless you change it. Current is the Remaining in the month before the start month."
			isLoading={isLoading}
			error={error}
			emptyMessage="No Rollovers carry over."
			bulkAction={{ label: "Use current balances", onClick: onUseCurrent }}
			rows={balances.map(({ target, name, groupName, currentBalance }) => {
				const key = forecastPlanTargetKey(target);
				const label = `Starting balance for ${name}`;
				const current = `Current: ${formatAmount(currentBalance, currency)}`;
				return {
					id: key,
					label: name,
					detail: groupName ? `${groupName} · ${current}` : current,
					editor: hideAmounts ? (
						<Input
							aria-label={label}
							value={AMOUNT_MASK}
							readOnly
							className="h-8 w-28 text-xs"
						/>
					) : (
						<MoneyInput
							label={label}
							value={chosen[key]}
							currency={currency}
							onChange={(balance) => onChoose(key, balance)}
							signed
							className="shrink-0"
						/>
					),
				};
			})}
		/>
	);
}
