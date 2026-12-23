import {
	type AccountType,
	isBudgetAccountType,
	isInvestmentAccountType,
	isLoanAccountType,
} from "@/lib/contracts/common";
import { DEFAULT_LOAN_TERMS } from "@/lib/contracts/loans";
import type { NormalizedAccount } from "../normalized-import";

/** "Ira's Checking" is a bank account, whatever else its name says. */
const BANK_ACCOUNT_NAME = /\b(checking|savings|cash|card)\b/i;

const TYPE_BY_NAME: readonly (readonly [RegExp, AccountType])[] = [
	[/\b(loans?|mortgage|heloc|line of credit)\b/i, "other_liability"],
	[/\b(401\s?\(?k\)?|403\s?\(?b\)?)(?!\w)/i, "inv_401k_403b"],
	[/\bira\b/i, "inv_ira"],
	[/\bhsa\b/i, "inv_hsa"],
	[/\b529\b/i, "inv_529"],
	[/\b(crypto|bitcoin|coinbase)\b/i, "inv_crypto"],
	[/\bbrokerage\b/i, "inv_brokerage"],
	[/\b(investments?|investing)\b/i, "inv_other"],
];

/**
 * The type a Monarch account starts with in Preview. Monarch's CSVs only name
 * accounts, so a name that reads as a loan or an investment starts off-budget
 * and any other account is a Checking account until the user classifies it.
 */
export function defaultMonarchAccountType(name: string): AccountType {
	if (BANK_ACCOUNT_NAME.test(name)) return "checking";
	return (
		TYPE_BY_NAME.find(([pattern]) => pattern.test(name))?.[1] ?? "checking"
	);
}

/** The account fields that follow from its type. */
export function monarchAccountClassification(
	type: AccountType,
): Pick<
	NormalizedAccount,
	"type" | "onBudget" | "valuationMode" | "loanTerms"
> {
	return {
		type,
		onBudget: isBudgetAccountType(type),
		// Monarch exports no loan terms; the user fills them in after the import.
		loanTerms: isLoanAccountType(type) ? { ...DEFAULT_LOAN_TERMS } : null,
		// Monarch exports no Holdings, so the ledger holds the account's value.
		...(isInvestmentAccountType(type) && { valuationMode: "balance_only" }),
	};
}
