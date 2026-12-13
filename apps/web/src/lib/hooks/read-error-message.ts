/** The `error` an API response carries, or `fallback` when it has none. */
export async function readErrorMessage(
	res: Response,
	fallback: string,
): Promise<string> {
	const data = (await res.json().catch(() => null)) as {
		error?: string;
	} | null;
	return typeof data?.error === "string" && data.error.length > 0
		? data.error
		: fallback;
}
