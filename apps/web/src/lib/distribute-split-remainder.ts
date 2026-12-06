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

	const weights = amounts.map((amount) => BigInt(Math.abs(amount)));
	const totalWeight = weights.reduce((total, weight) => total + weight, 0n);
	const sign = remainder < 0n ? -1n : 1n;
	const magnitude = sign * remainder;
	if (totalWeight === 0n) {
		const count = BigInt(amounts.length);
		const share = magnitude / count;
		const extra = Number(magnitude % count);
		return amounts.map((_, i) =>
			Number(sign * (share + (i < extra ? 1n : 0n))),
		);
	}

	let residual = magnitude;
	const shares = amounts.map((amount, index) => {
		const weight = weights[index];
		const capacity = MAX_MINOR - sign * BigInt(amount);
		// Round to the nearest unit, limited by what the line can hold.
		const allocated = min(
			(magnitude * weight + totalWeight / 2n) / totalWeight,
			capacity,
		);
		residual -= allocated;
		return { index, weight, capacity, allocated };
	});
	if (residual !== 0n) {
		// Correct the largest line first, breaking ties by editor order. Only
		// spill to other lines if the correction would reverse direction or overflow.
		const ranked = [...shares].sort(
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

	return amounts.map((amount, i) =>
		Number(BigInt(amount) + sign * shares[i].allocated),
	);
}
