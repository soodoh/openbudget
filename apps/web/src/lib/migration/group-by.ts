/** `rows` by `key`, each group in the rows' own order. */
export function groupBy<T>(
	rows: readonly T[],
	key: (row: T) => string,
): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const row of rows) {
		const list = groups.get(key(row));
		if (list) list.push(row);
		else groups.set(key(row), [row]);
	}
	return groups;
}
