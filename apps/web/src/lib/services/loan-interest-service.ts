import { and, eq, isNull, lt, lte, or, sql } from "drizzle-orm";
import { financialAccount, loanAccountProfile, transaction } from "@/db/schema";
import {
	addMonths,
	clampDayToMonth,
	type Day,
	type Minor,
	monthFromDay,
	SYSTEM_PAYEE_NAMES,
} from "@/lib/contracts/common";
import type { LoanTerms } from "@/lib/contracts/loans";
import { generateId } from "@/lib/id";
import { budgetValuationDate } from "@/lib/market-data/budget-valuation-date";
import { lastDueMonth, monthlyInterest } from "@/lib/planning/loan-interest";
import { loanTermsColumns } from "./loan-account-profile";
import { type DbExecutor, type LedgerDb, PayeeService } from "./payee-service";
import {
	attributedReviewerId,
	decideNewRowReview,
	loadReviewPolicy,
	type ReviewPolicy,
} from "./review-policy";

type DueLoan = ReturnType<typeof selectDueLoans>[number];

/** Posts the monthly interest, escrow and fees of open **Loan Accounts**. */
export class LoanInterestService {
	constructor(private readonly db: LedgerDb) {}

	/**
	 * One transaction for each due date since the loan's
	 * `lastInterestPostedMonth`, up to today in the Budget's timezone. That
	 * month moves on even when nothing is owed or a posting is later edited or
	 * deleted, so no month is ever posted twice.
	 */
	catchUp(budgetId: string, now = new Date()): void {
		this.db.transaction(
			(tx) => {
				const today = budgetValuationDate(tx, budgetId, now);
				const loans = selectDueLoans(tx, budgetId, today);
				if (loans.length === 0) return;
				const policy = loadReviewPolicy(tx, budgetId);
				for (const loan of loans) postDueMonths(tx, loan, today, policy);
			},
			{ behavior: "immediate" },
		);
	}
}

/** Open loans with auto-interest on that this month may still post for. */
function selectDueLoans(db: DbExecutor, budgetId: string, today: Day) {
	return db
		.select({
			budgetId: financialAccount.budgetId,
			accountId: financialAccount.id,
			attributedUserId: financialAccount.attributedUserId,
			lastInterestPostedMonth: loanAccountProfile.lastInterestPostedMonth,
			updatedAt: loanAccountProfile.updatedAt,
			...loanTermsColumns,
		})
		.from(loanAccountProfile)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, loanAccountProfile.accountId),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(financialAccount.closed, false),
				eq(loanAccountProfile.autoInterestEnabled, true),
				or(
					isNull(loanAccountProfile.lastInterestPostedMonth),
					lt(loanAccountProfile.lastInterestPostedMonth, monthFromDay(today)),
				),
			),
		)
		.all();
}

function postDueMonths(
	tx: DbExecutor,
	loan: DueLoan,
	today: Day,
	policy: ReviewPolicy,
): void {
	// Only a loan from before auto-interest has no month yet: the upgrade
	// stamped its `updatedAt`, and it starts after that day.
	let posted =
		loan.lastInterestPostedMonth ??
		lastDueMonth(
			budgetValuationDate(tx, loan.budgetId, loan.updatedAt),
			loan.paymentDueDay,
		);
	const through = lastDueMonth(today, loan.paymentDueDay);
	while (posted < through) {
		posted = addMonths(posted, 1);
		postMonth(tx, loan, clampDayToMonth(posted, loan.paymentDueDay), policy);
	}
	if (posted === loan.lastInterestPostedMonth) return;
	tx.update(loanAccountProfile)
		.set({ lastInterestPostedMonth: posted })
		.where(eq(loanAccountProfile.accountId, loan.accountId))
		.run();
}

/** Posts one month, unless the loan owes nothing on `dueDate`. */
function postMonth(
	tx: DbExecutor,
	loan: DueLoan,
	dueDate: Day,
	policy: ReviewPolicy,
): void {
	const debt = debtOn(tx, loan.accountId, dueDate);
	if (debt <= 0) return;
	const interest = monthlyInterest(debt, loan.aprBasisPoints);
	const total = interest + loan.monthlyEscrowFees;
	if (total === 0) return;
	const { id: payeeId } = new PayeeService(tx).findOrCreateByName(
		loan.budgetId,
		SYSTEM_PAYEE_NAMES.loanInterest,
	);
	tx.insert(transaction)
		.values({
			id: generateId(),
			accountId: loan.accountId,
			date: dueDate,
			amount: -total,
			payeeId,
			memo: postingMemo(interest, loan),
			attributedUserId: loan.attributedUserId,
			...decideNewRowReview(policy, {
				origin: "scheduled",
				uncategorized: false,
				attributedReviewerId: attributedReviewerId(
					tx,
					loan.budgetId,
					loan.attributedUserId,
				),
			}),
		})
		.run();
}

/** What the loan owes counting only transactions dated through `day`. */
function debtOn(db: DbExecutor, accountId: string, day: Day): Minor {
	const row = db
		.select({ balance: sql<number>`coalesce(sum(${transaction.amount}), 0)` })
		.from(transaction)
		.where(
			and(eq(transaction.accountId, accountId), lte(transaction.date, day)),
		)
		.get();
	return -(row?.balance ?? 0);
}

/** Names what the amount covers, without amounts that Hide Amounts would miss. */
function postingMemo(
	interest: Minor,
	{ monthlyEscrowFees }: LoanTerms,
): string {
	if (monthlyEscrowFees === 0) return "Monthly interest";
	return interest === 0
		? "Monthly escrow and fees"
		: "Monthly interest, escrow and fees";
}
