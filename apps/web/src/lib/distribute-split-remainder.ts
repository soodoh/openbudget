import type { Minor } from "./contracts/common";

const MAX_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

function min(a: bigint, b: bigint) {
	return a < b ? a : b;
}

/** Distribute between safe integer amounts whose new total is also a safe integer. */
export function distributeSplitRemainder(
	amounts: readonly Minor[],
	remainder: bigint,
): Minor[] {
	if (amounts.length === 0 || remainder === 0n) return [...amounts];

	const sign = remainder < 0n ? -1n : 1n;
	const shares = amounts.map((amount, index) => ({
		index,
		weight: BigInt(Math.abs(amount)),
		capacity: MAX_MINOR - sign * BigInt(amount),
		allocated: 0n,
	}));
	let unallocated = sign * remainder;
	let eligible = shares;
	let totalWeight = shares.reduce((total, share) => total + share.weight, 0n);

	// Set aside lines that cannot hold their proportional share, then recalculate
	// the proportions without them. Do this before rounding any remaining share.
	while (totalWeight > 0n && unallocated > 0n) {
		const fitting = eligible.filter((share) => {
			if (unallocated * share.weight <= share.capacity * totalWeight) {
				return true;
			}
			share.allocated = share.capacity;
			return false;
		});
		if (fitting.length === eligible.length) break;
		for (const share of eligible) unallocated -= share.allocated;
		eligible = fitting;
		totalWeight = eligible.reduce((total, share) => total + share.weight, 0n);
	}

	if (unallocated > 0n && totalWeight === 0n) {
		const count = BigInt(eligible.length);
		const evenShare = unallocated / count;
		const extra = Number(unallocated % count);
		for (const [index, share] of eligible.entries()) {
			share.allocated = evenShare + (index < extra ? 1n : 0n);
		}
	} else if (unallocated > 0n) {
		let residual = unallocated;
		for (const share of eligible) {
			share.allocated =
				(unallocated * share.weight + totalWeight / 2n) / totalWeight;
			residual -= share.allocated;
		}
		if (residual !== 0n) {
			// Correct the largest line first, breaking ties by editor order. Only
			// spill to other lines if correction would reverse direction or overflow.
			const ranked = [...eligible].sort(
				(a, b) => Number(b.weight - a.weight) || a.index - b.index,
			);
			for (const share of ranked) {
				const correction =
					residual > 0n
						? min(residual, share.capacity - share.allocated)
						: -min(-residual, share.allocated);
				share.allocated += correction;
				residual -= correction;
				if (residual === 0n) break;
			}
		}
	}

	return amounts.map((amount, i) =>
		Number(BigInt(amount) + sign * shares[i].allocated),
	);
}
