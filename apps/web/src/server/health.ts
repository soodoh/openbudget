const NO_STORE_HEADERS = {
	"content-type": "application/json; charset=utf-8",
	"cache-control": "no-store",
} as const;

function probeResponse(
	method: string,
	status: 200 | 503,
	body: { status: "ok" | "unavailable" },
): Response {
	const isHead = method.toUpperCase() === "HEAD";
	return new Response(isHead ? null : JSON.stringify(body), {
		status,
		headers: NO_STORE_HEADERS,
	});
}

/** `/health/live`: the process serves HTTP. */
export function handleLivenessProbe(method = "GET"): Response {
	return probeResponse(method, 200, { status: "ok" });
}

/** `/health/ready`: 200 once the database is open and migrated, else 503. */
export async function handleReadinessProbe(
	isReady: () => boolean | Promise<boolean>,
	method = "GET",
): Promise<Response> {
	let ready = false;
	try {
		ready = await isReady();
	} catch {
		ready = false;
	}
	return ready
		? probeResponse(method, 200, { status: "ok" })
		: probeResponse(method, 503, { status: "unavailable" });
}

/** Imports the database module, which opens it and runs migrations, then checks it. */
export async function isDatabaseReady(): Promise<boolean> {
	const database = await import("../db");
	return database.isDatabaseReady();
}
