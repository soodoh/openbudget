import { eq, inArray, sql } from "drizzle-orm";
import {
	category,
	categoryGroup,
	financialAccount,
	loanAccountProfile,
} from "@/db/schema";
import type { TargetDefinition } from "@/lib/contracts/budget";
import type { CategoryGroupKind, Minor } from "@/lib/contracts/common";
import {
	monthlyTargetAmount,
	PAIRED_TARGET_AMOUNT_REQUIRED,
	PAIRED_TARGET_BELOW_MINIMUM,
	type PairedTargetTerms,
	pairedCategoryRefusal,
	pairedTargetAmount,
	pairedTargetRefusal,
} from "@/lib/contracts/loan-pairing";
import { targetDefinitionFromInput } from "@/lib/planning/target-definition";
import { type DbExecutor, ServiceError } from "./payee-service";
import { readCategoryTarget, saveCategoryTarget } from "./target-store";

/** A paired **Loan Account**, with the terms its Category's Target follows. */
interface PairedLoan extends PairedTargetTerms {
	accountId: string;
	name: string;
}

const pairedLoanColumns = {
	accountId: loanAccountProfile.accountId,
	name: financialAccount.name,
	minimumPayment: loanAccountProfile.minimumPayment,
	paymentDueDay: loanAccountProfile.paymentDueDay,
};

/** The loan paired with a Category, or null. */
function readPairedLoan(db: DbExecutor, categoryId: string): PairedLoan | null {
	return (
		db
			.select(pairedLoanColumns)
			.from(loanAccountProfile)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, loanAccountProfile.accountId),
			)
			.where(eq(loanAccountProfile.pairedCategoryId, categoryId))
			.get() ?? null
	);
}

/**
 * Stores a loan's **Paired Category**, or none, without touching its Target.
 * Keeps `updatedAt`, because a loan from before auto-interest starts posting
 * after that day.
 */
export function savePairedCategory(
	db: DbExecutor,
	accountId: string,
	categoryId: string | null,
): void {
	db.update(loanAccountProfile)
		.set({
			pairedCategoryId: categoryId,
			updatedAt: sql`${loanAccountProfile.updatedAt}`,
		})
		.where(eq(loanAccountProfile.accountId, accountId))
		.run();
}

/** Saves the `Monthly Debt Payment` Target, unless the Category has it already. */
function savePairedTarget(
	tx: DbExecutor,
	categoryId: string,
	amount: Minor,
	dayOfMonth: number,
): void {
	const current = readCategoryTarget(tx, categoryId);
	if (
		current?.cadence === "monthly" &&
		current.rolloverBehavior === "set_aside" &&
		current.amount === amount &&
		current.dayOfMonth === dayOfMonth
	)
		return;
	saveCategoryTarget(
		tx,
		categoryId,
		targetDefinitionFromInput({
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount,
			dayOfMonth,
		}),
	);
}

/** Why a loan can't be paired with this Category, or null when it can. */
function categoryPairingRefusal(
	db: DbExecutor,
	categoryId: string,
	accountId: string,
): { status: 409 | 422; message: string } | null {
	const row = db
		.select({
			groupKind: sql<CategoryGroupKind>`${categoryGroup.kind}`,
			linkedAccountId: category.linkedAccountId,
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(category.id, categoryId))
		.get();
	if (!row) throw new ServiceError(404, "Category not found");
	const message = pairedCategoryRefusal(row);
	if (message) return { status: 422, message };
	const other = readPairedLoan(db, categoryId);
	return other && other.accountId !== accountId
		? {
				status: 409,
				message: `This Category is already paired with the loan "${other.name}"`,
			}
		: null;
}

/** A loan's terms with its **Paired Category**, or null when it isn't a loan. */
function readLoanPairing(db: DbExecutor, accountId: string) {
	return (
		db
			.select({
				categoryId: loanAccountProfile.pairedCategoryId,
				minimumPayment: loanAccountProfile.minimumPayment,
				paymentDueDay: loanAccountProfile.paymentDueDay,
			})
			.from(loanAccountProfile)
			.where(eq(loanAccountProfile.accountId, accountId))
			.get() ?? null
	);
}

/**
 * Pairs a loan with a Category of its Zero-Based Budget and saves the
 * Category's Target, after the loan's terms are saved. A chosen amount replaces
 * the Target of the Category the loan already has, but never lowers that of a
 * newly paired one. The caller has checked the mode, the account
 * (`pairedAccountRefusal`) and that both belong to the Budget. 409s when the
 * Category is paired with another loan, 422s when it or the amount isn't
 * allowed.
 */
export function pairLoan(
	tx: DbExecutor,
	accountId: string,
	categoryId: string,
	chosenAmount: Minor | undefined,
): void {
	const loan = readLoanPairing(tx, accountId);
	if (!loan) throw new ServiceError(404, "Loan Account not found");
	const refusal = categoryPairingRefusal(tx, categoryId, accountId);
	if (refusal) throw new ServiceError(refusal.status, refusal.message);
	const alreadyPaired = loan.categoryId === categoryId;
	if (alreadyPaired && chosenAmount === undefined) {
		syncPairedTarget(tx, accountId);
		return;
	}
	const amount = pairedTargetAmount(
		loan,
		alreadyPaired ? null : readCategoryTarget(tx, categoryId),
		chosenAmount,
	);
	if (amount === null)
		throw new ServiceError(422, PAIRED_TARGET_AMOUNT_REQUIRED);
	if (chosenAmount !== undefined && chosenAmount < loan.minimumPayment)
		throw new ServiceError(422, PAIRED_TARGET_BELOW_MINIMUM);
	savePairedCategory(tx, accountId, categoryId);
	savePairedTarget(tx, categoryId, amount, loan.paymentDueDay);
}

/**
 * After a loan's terms change, raises its paired Target to the minimum and
 * moves it to the due day. Never lowers it. Does nothing for an unpaired loan.
 */
export function syncPairedTarget(tx: DbExecutor, accountId: string): void {
	const loan = readLoanPairing(tx, accountId);
	if (!loan?.categoryId) return;
	savePairedTarget(
		tx,
		loan.categoryId,
		Math.max(
			loan.minimumPayment,
			monthlyTargetAmount(readCategoryTarget(tx, loan.categoryId)),
		),
		loan.paymentDueDay,
	);
}

/**
 * Moves the pairing of a Category being replaced to `survivorId`, along with
 * what its Target sets aside, unless the survivor has a higher monthly Target.
 * A survivor that can't be paired, or already is, leaves the pairing behind, and
 * deleting the replaced Category then unpairs the loan.
 */
export function movePairings(
	tx: DbExecutor,
	replacedIds: string[],
	survivorId: string,
): void {
	const paired = tx
		.select({
			...pairedLoanColumns,
			categoryId: category.id,
		})
		.from(loanAccountProfile)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, loanAccountProfile.accountId),
		)
		.innerJoin(category, eq(category.id, loanAccountProfile.pairedCategoryId))
		.where(inArray(category.id, replacedIds))
		.all();
	for (const loan of paired) {
		if (categoryPairingRefusal(tx, survivorId, loan.accountId)) continue;
		const amount = Math.max(
			loan.minimumPayment,
			monthlyTargetAmount(readCategoryTarget(tx, loan.categoryId)),
			monthlyTargetAmount(readCategoryTarget(tx, survivorId)),
		);
		savePairedCategory(tx, loan.accountId, survivorId);
		savePairedTarget(tx, survivorId, amount, loan.paymentDueDay);
	}
}

/**
 * The Target to save for a Category: `definition` itself, unless a loan is
 * paired with the Category. Then a definition without a due day takes the
 * loan's, and one the pairing doesn't allow 422s, naming the loan.
 */
export function requirePairedTargetAllowed(
	tx: DbExecutor,
	categoryId: string,
	definition: TargetDefinition,
): TargetDefinition {
	const loan = readPairedLoan(tx, categoryId);
	if (!loan) return definition;
	const dated = {
		...definition,
		dayOfMonth: definition.dayOfMonth ?? loan.paymentDueDay,
	};
	const refusal = pairedTargetRefusal(loan, dated);
	if (refusal) throw new ServiceError(422, refusal);
	return dated;
}

/** 422s, naming the loan, when one is paired with the Category. */
export function requireTargetDeletable(
	tx: DbExecutor,
	categoryId: string,
): void {
	const loan = readPairedLoan(tx, categoryId);
	const refusal = loan && pairedTargetRefusal(loan, null);
	if (refusal) throw new ServiceError(422, refusal);
}
