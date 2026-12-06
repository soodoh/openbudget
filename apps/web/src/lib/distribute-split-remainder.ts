import type { Minor } from "./contracts/common";

export function distributeSplitRemainder(
	amounts: readonly Minor[],
	remainder: Minor,
): Minor[] {
	if (amounts.length === 0 || remainder === 0) return [...amounts];

	const weights = amounts.map((amount) => BigInt(Math.abs(amount)));
	let totalWeight = 0n;
	let largest = 0;
	for (let i = 0; i < weights.length; i++) {
		totalWeight += weights[i];
		if (weights[i] > weights[largest]) largest = i;
	}

	const magnitude = BigInt(Math.abs(remainder));
	const sign = remainder < 0 ? -1n : 1n;
	if (totalWeight === 0n) {
		const count = BigInt(amounts.length);
		const share = magnitude / count;
		const extra = Number(magnitude % count);
		return amounts.map((_, i) =>
			Number(sign * (share + (i < extra ? 1n : 0n))),
		);
	}

	let residual = magnitude;
	const shares = weights.map((weight) => {
		// Round each share to the nearest minor unit before correcting the total.
		const share = (magnitude * weight + totalWeight / 2n) / totalWeight;
		residual -= share;
		return share;
	});
	shares[largest] += residual;

	return amounts.map((amount, i) => Number(BigInt(amount) + sign * shares[i]));
}
