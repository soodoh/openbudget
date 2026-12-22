/** An APR held in basis points, as a percentage. */
export function formatApr(aprBasisPoints: number): string {
	return `${(aprBasisPoints / 100).toFixed(2)}%`;
}
