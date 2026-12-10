import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { AttachmentSummary } from "@/lib/contracts/ledger";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { TransactionService } from "@/lib/services/transaction-service";
import type { AttachmentConfig } from "@/server/config";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function png(sizeBytes: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(sizeBytes);
	bytes.set(PNG_SIGNATURE);
	bytes.fill(0x42, PNG_SIGNATURE.length);
	return bytes;
}

const pdf = () => new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
const svg = () =>
	new TextEncoder().encode(
		'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
	);

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;

function handler(
	route: { Route: { options: { server?: { handlers?: unknown } } } },
	method: string,
): Handler {
	const handlers = route.Route.options.server?.handlers as
		| Record<string, Handler>
		| undefined;
	const fn = handlers?.[method];
	if (typeof fn !== "function") throw new Error(`Missing ${method} handler`);
	return fn;
}

describe("Attachment routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let dataDir: string;
	let budgetA: string;
	let budgetB: string;
	let transactionA: string;

	function addUser(id: string) {
		db.insert(schema.user)
			.values({
				id,
				name: id,
				email: `${id}@example.com`,
				emailVerified: false,
			})
			.run();
	}

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		dataDir = mkdtempSync(join(tmpdir(), "openbudget-attachments-"));
		for (const id of ["owner", "editor", "viewer", "outsider"]) addUser(id);
		budgetA = new BudgetService(db).create("owner", { name: "Household" }).id;
		budgetB = new BudgetService(db).create("outsider", { name: "Other" }).id;
		for (const role of ["editor", "viewer"] as const) {
			db.insert(schema.budgetMember)
				.values({
					id: `${role}-membership`,
					budgetId: budgetA,
					userId: role,
					role,
				})
				.run();
		}
		const accountId = new AccountService(db).create(budgetA, {
			name: "Checking",
			type: "checking",
		}).id;
		transactionA = new TransactionService(db).create(budgetA, {
			accountId,
			date: "2026-03-05",
			amount: -5000,
		}).id;

		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: async ({ headers }: { headers: Headers }) => {
						const id = headers.get("x-test-user");
						return id ? { user: { id } } : null;
					},
				},
			},
		}));
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
		rmSync(dataDir, { recursive: true, force: true });
	});

	async function loadRoutes(
		attachments: Pick<
			Partial<AttachmentConfig>,
			"maxBytes" | "maxPerTransaction"
		> = {},
	) {
		mockConfig({ dataDir, attachments });
		const [collection, attachmentRoute] = await Promise.all([
			import(
				"@/routes/api/budgets/$budgetId/transactions/$transactionId.attachments"
			),
			import("@/routes/api/budgets/$budgetId/attachments/$attachmentId"),
		]);
		const headers = (user: string | null): HeadersInit =>
			user ? { "x-test-user": user } : {};

		return {
			upload(
				user: string | null,
				file: { name: string; type: string; bytes: Uint8Array<ArrayBuffer> },
				budgetId = budgetA,
				transactionId = transactionA,
			) {
				const form = new FormData();
				form.set(
					"file",
					new File([file.bytes], file.name, { type: file.type }),
				);
				return handler(
					collection,
					"POST",
				)({
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/transactions/${transactionId}/attachments`,
						{ method: "POST", body: form, headers: headers(user) },
					),
					params: { budgetId, transactionId },
				});
			},
			list(
				user: string | null,
				budgetId = budgetA,
				transactionId = transactionA,
			) {
				return handler(
					collection,
					"GET",
				)({
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/transactions/${transactionId}/attachments`,
						{ headers: headers(user) },
					),
					params: { budgetId, transactionId },
				});
			},
			download(user: string | null, attachmentId: string, budgetId = budgetA) {
				return handler(
					attachmentRoute,
					"GET",
				)({
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/attachments/${attachmentId}`,
						{ headers: headers(user) },
					),
					params: { budgetId, attachmentId },
				});
			},
			remove(user: string | null, attachmentId: string, budgetId = budgetA) {
				return handler(
					attachmentRoute,
					"DELETE",
				)({
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/attachments/${attachmentId}`,
						{ method: "DELETE", headers: headers(user) },
					),
					params: { budgetId, attachmentId },
				});
			},
		};
	}

	const storedFile = (budgetId: string, attachmentId: string) =>
		join(dataDir, "attachments", budgetId, attachmentId);

	async function listed(response: Response): Promise<AttachmentSummary[]> {
		expect(response.status).toBe(200);
		return response.json();
	}

	it("follows the worked example: a fifth upload fits, a sixth is over the count limit, and spoofed SVG is refused", async () => {
		const api = await loadRoutes();
		for (let i = 1; i <= 4; i += 1) {
			const seeded = await api.upload("editor", {
				name: `scan-${i}.pdf`,
				type: "application/pdf",
				bytes: pdf(),
			});
			expect(seeded.status).toBe(201);
		}

		const spoofed = await api.upload("editor", {
			name: "receipt.jpg",
			type: "image/jpeg",
			bytes: svg(),
		});
		expect(spoofed.status).toBe(415);
		expect((await spoofed.json()).error).toMatch(/unsupported file type/i);
		expect(await listed(await api.list("editor"))).toHaveLength(4);

		const fifth = await api.upload("editor", {
			name: "receipt.png",
			type: "application/octet-stream",
			bytes: png(2 * 1024 * 1024),
		});
		expect(fifth.status).toBe(201);
		const created: AttachmentSummary = await fifth.json();
		expect(created).toMatchObject({
			budgetId: budgetA,
			transactionId: transactionA,
			filename: "receipt.png",
			mimeType: "image/png",
			sizeBytes: 2 * 1024 * 1024,
			uploadedByUserId: "editor",
		});
		expect(created.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(
			readFileSync(join(dataDir, "attachments", budgetA, created.id)).length,
		).toBe(2 * 1024 * 1024);
		expect(await listed(await api.list("editor"))).toHaveLength(5);

		const sixth = await api.upload("editor", {
			name: "invoice.pdf",
			type: "application/pdf",
			bytes: pdf(),
		});
		expect(sixth.status).toBe(409);
		expect((await sixth.json()).error).toMatch(/at most 5 Attachments/);
		expect(await listed(await api.list("editor"))).toHaveLength(5);
	});

	it("lets a Viewer list and download but not upload, and refuses non-members and anonymous requests", async () => {
		const api = await loadRoutes();
		const uploaded = await api.upload("owner", {
			name: "receipt.png",
			type: "image/png",
			bytes: png(64),
		});
		expect(uploaded.status).toBe(201);
		const { id } = (await uploaded.json()) as AttachmentSummary;

		expect(await listed(await api.list("viewer"))).toEqual([
			expect.objectContaining({ id, filename: "receipt.png" }),
		]);
		expect((await api.download("viewer", id)).status).toBe(200);
		expect(
			(
				await api.upload("viewer", {
					name: "x.png",
					type: "image/png",
					bytes: png(64),
				})
			).status,
		).toBe(403);

		const file = { name: "x.png", type: "image/png", bytes: png(64) };
		expect((await api.list("outsider")).status).toBe(403);
		expect((await api.download("outsider", id)).status).toBe(403);
		expect((await api.upload("outsider", file)).status).toBe(403);

		expect((await api.list(null)).status).toBe(401);
		expect((await api.download(null, id)).status).toBe(401);
		expect((await api.upload(null, file)).status).toBe(401);

		expect(await listed(await api.list("owner"))).toHaveLength(1);
	});

	it("answers 404 for budget A's Attachment or transaction requested through budget B", async () => {
		const api = await loadRoutes();
		const uploaded = await api.upload("owner", {
			name: "receipt.png",
			type: "image/png",
			bytes: png(64),
		});
		const { id } = (await uploaded.json()) as AttachmentSummary;

		expect((await api.download("outsider", id, budgetB)).status).toBe(404);
		expect((await api.list("outsider", budgetB, transactionA)).status).toBe(
			404,
		);
		expect(
			(
				await api.upload(
					"outsider",
					{ name: "x.png", type: "image/png", bytes: png(64) },
					budgetB,
					transactionA,
				)
			).status,
		).toBe(404);
		expect(await listed(await api.list("owner"))).toHaveLength(1);
		expect((await api.download("owner", "no-such-attachment")).status).toBe(
			404,
		);
	});

	it("lets an Owner or Editor delete an Attachment: its row and file are gone and later downloads answer 404", async () => {
		const api = await loadRoutes();
		const ids: string[] = [];
		for (const name of ["a.png", "b.png"]) {
			const uploaded = await api.upload("owner", {
				name,
				type: "image/png",
				bytes: png(64),
			});
			ids.push(((await uploaded.json()) as AttachmentSummary).id);
		}
		const [first, second] = ids;

		const viewer = await api.remove("viewer", first);
		expect(viewer.status).toBe(403);
		expect(existsSync(storedFile(budgetA, first))).toBe(true);
		expect((await api.download("owner", first)).status).toBe(200);

		expect((await api.remove("outsider", first, budgetB)).status).toBe(404);
		expect((await api.remove(null, first)).status).toBe(401);
		expect(existsSync(storedFile(budgetA, first))).toBe(true);

		const byEditor = await api.remove("editor", first);
		expect(byEditor.status).toBe(200);
		expect(existsSync(storedFile(budgetA, first))).toBe(false);
		expect((await api.download("owner", first)).status).toBe(404);
		expect((await api.remove("editor", first)).status).toBe(404);

		expect((await api.remove("owner", second)).status).toBe(200);
		expect(existsSync(storedFile(budgetA, second))).toBe(false);
		expect(await listed(await api.list("viewer"))).toEqual([]);
	});

	it("downloads the stored bytes with the detected type, a safe filename and private, no-sniff headers", async () => {
		const api = await loadRoutes();
		const bytes = png(300);
		const uploaded = await api.upload("owner", {
			name: 'C:\\scans\\Café "receipt"\r\n.png',
			type: "text/html",
			bytes,
		});
		const { id } = (await uploaded.json()) as AttachmentSummary;

		const response = await api.download("viewer", id);

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		expect(response.headers.get("content-length")).toBe("300");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		const cacheControl = response.headers.get("cache-control") ?? "";
		expect(cacheControl).toContain("private");
		expect(cacheControl).toContain("no-store");
		expect(response.headers.get("content-disposition")).toBe(
			`attachment; filename="Caf_ _receipt_.png"; filename*=UTF-8''Caf%C3%A9%20%22receipt%22.png`,
		);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
	});

	it("enforces the per-file size and per-transaction count limits from config", async () => {
		const api = await loadRoutes({ maxBytes: 1024, maxPerTransaction: 1 });

		const tooBig = await api.upload("editor", {
			name: "big.png",
			type: "image/png",
			bytes: png(1025),
		});
		expect(tooBig.status).toBe(413);
		const tooBigBody = await tooBig.json();
		expect(tooBigBody.error).toMatch(/at most 1 KiB/);
		// Far past the limit, the request reader refuses the body before the
		// service sees it; the client still gets the same answer.
		const wayTooBig = await api.upload("editor", {
			name: "huge.png",
			type: "image/png",
			bytes: png(200 * 1024),
		});
		expect(wayTooBig.status).toBe(413);
		expect(await wayTooBig.json()).toEqual(tooBigBody);

		const empty = await api.upload("editor", {
			name: "empty.pdf",
			type: "application/pdf",
			bytes: new Uint8Array(),
		});
		expect(empty.status).toBe(400);

		expect(
			(
				await api.upload("editor", {
					name: "a.png",
					type: "image/png",
					bytes: png(1024),
				})
			).status,
		).toBe(201);
		expect(
			(
				await api.upload("editor", {
					name: "b.png",
					type: "image/png",
					bytes: png(10),
				})
			).status,
		).toBe(409);
		expect(await listed(await api.list("editor"))).toHaveLength(1);
	});

	it("refuses a request with no file part", async () => {
		const api = await loadRoutes();
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/transactions/$transactionId.attachments"
		);
		const form = new FormData();
		form.set("note", "no file here");
		const response = await handler(
			{ Route },
			"POST",
		)({
			request: new Request("http://localhost/upload", {
				method: "POST",
				body: form,
				headers: { "x-test-user": "editor" },
			}),
			params: { budgetId: budgetA, transactionId: transactionA },
		});

		expect(response.status).toBe(400);
		expect(await listed(await api.list("editor"))).toEqual([]);
	});

	it("leaves no visible row when the metadata insert fails after the file is stored", async () => {
		const api = await loadRoutes();
		(db as unknown as { $client: { exec(sql: string): void } }).$client.exec(`
			CREATE TRIGGER fail_attachment_insert BEFORE INSERT ON transaction_attachment
			BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;
		`);

		await expect(
			api.upload("editor", {
				name: "a.png",
				type: "image/png",
				bytes: png(64),
			}),
		).rejects.toThrow("disk I/O error");

		expect(await listed(await api.list("editor"))).toEqual([]);
	});
});
