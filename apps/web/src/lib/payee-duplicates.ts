import { foldPayeeName } from "@/lib/contracts/common";

/**
 * Duplicate Suggestions: a deterministic scanner that groups Payees whose
 * names share a normalized stem, such as `STARBUCKS #1234` and `Starbucks`.
 * Pure, so the same Payees always produce the same groups.
 */

const APOSTROPHES = /['‘’ʼ]/g;
const NON_WORD = /[^\p{L}\p{N}]+/gu;
const DIGIT = /\d/;
const CORPORATE_SUFFIXES: ReadonlySet<string> = new Set([
	"inc",
	"llc",
	"co",
	"corp",
	"corporation",
	"ltd",
	"company",
	"plc",
	"lp",
]);

/**
 * Case-folds, drops apostrophes (`joe's` → `joes`), turns other punctuation
 * into spaces, then strips trailing store-number/location tokens (any token
 * with a digit) and corporate suffixes. A name that would strip to nothing
 * keeps its unstripped tokens.
 */
export function normalizePayeeStem(name: string): string {
	const folded = foldPayeeName(name.normalize("NFKC"));
	const tokens = folded
		.replace(APOSTROPHES, "")
		.replace(NON_WORD, " ")
		.split(" ")
		.filter(Boolean);
	let end = tokens.length;
	while (end > 0) {
		const last = tokens[end - 1];
		if (!DIGIT.test(last) && !CORPORATE_SUFFIXES.has(last)) break;
		end -= 1;
	}
	if (end > 0) return tokens.slice(0, end).join(" ");
	return tokens.length > 0 ? tokens.join(" ") : folded;
}

export type DuplicatePayeeGroup<T> = { stem: string; payees: T[] };

function compare(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function comparePayees<T extends { id: string; name: string }>(a: T, b: T) {
	return (
		compare(a.name.toLocaleLowerCase(), b.name.toLocaleLowerCase()) ||
		compare(a.name, b.name) ||
		compare(a.id, b.id)
	);
}

/**
 * Groups of two or more Payees with equal stems (never prefixes), sorted by
 * stem, each group's Payees sorted by name then id.
 */
export function groupDuplicatePayees<T extends { id: string; name: string }>(
	payees: readonly T[],
): DuplicatePayeeGroup<T>[] {
	const byStem = new Map<string, T[]>();
	for (const payee of payees) {
		const stem = normalizePayeeStem(payee.name);
		const group = byStem.get(stem);
		if (group) group.push(payee);
		else byStem.set(stem, [payee]);
	}
	return [...byStem]
		.filter(([, group]) => group.length > 1)
		.map(([stem, group]) => ({ stem, payees: group.sort(comparePayees) }))
		.sort((a, b) => compare(a.stem, b.stem));
}
