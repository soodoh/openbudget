const preferencePaths = {
	hideAmounts: "/api/settings/hide-amounts",
	differentiateWithoutColor: "/api/settings/differentiate-without-color",
};

export async function saveDisplayPreference(
	preference: keyof typeof preferencePaths,
	value: boolean,
): Promise<void> {
	const response = await fetch(preferencePaths[preference], {
		method: "PUT",
		keepalive: true,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ [preference]: value }),
	});
	if (!response.ok) throw new Error(`Unable to save ${preference}`);
}
