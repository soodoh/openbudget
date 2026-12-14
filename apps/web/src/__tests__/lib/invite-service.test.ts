import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { InviteService } from "@/lib/services/invite-service";
import { createTestDb } from "../test-utils";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("InviteService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: InviteService;
	beforeEach(() => {
		vi.useRealTimers();
		db = createTestDb();
		db.insert(schema.user)
			.values(
				["owner", "guest", "other"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
					emailVerified: false,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values([
				{ id: "b", name: "Budget", createdBy: "owner" },
				{ id: "b2", name: "Other", createdBy: "owner" },
			])
			.run();
		db.insert(schema.budgetMember)
			.values({ id: "m", budgetId: "b", userId: "owner", role: "owner" })
			.run();
		service = new InviteService(db);
	});

	it("shows the raw token once and stores only its SHA-256 hash", () => {
		const { invite, token } = service.create("b", "owner", "owner", {
			role: "editor",
		});
		const [row] = db.select().from(schema.budgetInvite).all();
		expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
		expect(row.tokenHash).not.toContain(token);
		expect(row.role).toBe("editor");
		expect(row.createdByUserId).toBe("owner");
		expect(invite.expiresAt.getTime() - invite.createdAt.getTime()).toBe(
			14 * DAY_MS,
		);
		expect(JSON.stringify(service.listPending("b", "owner"))).not.toContain(
			token,
		);
		expect(() =>
			service.create("missing-budget", "owner", "owner", { role: "editor" }),
		).toThrow(expect.objectContaining({ status: 404 }));
	});

	it("lets only an Owner create, list, and revoke invites", () => {
		for (const role of ["editor", "viewer"] as const) {
			expect(() =>
				service.create("b", "guest", role, { role: "viewer" }),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(() => service.listPending("b", role)).toThrow(
				expect.objectContaining({ status: 403 }),
			);
		}
		expect(() =>
			service.create("b", "owner", "owner", { role: "owner" as "editor" }),
		).toThrow(expect.objectContaining({ status: 400 }));
	});

	it("redeems for an existing user with the invited role", () => {
		const { token } = service.create("b", "owner", "owner", { role: "viewer" });
		expect(service.redeem(token, "guest")).toEqual({
			budgetId: "b",
			role: "viewer",
		});
		expect(
			db
				.select()
				.from(schema.budgetMember)
				.where(eq(schema.budgetMember.userId, "guest"))
				.get(),
		).toMatchObject({ budgetId: "b", role: "viewer" });
		const [row] = db.select().from(schema.budgetInvite).all();
		expect(row.redeemedByUserId).toBe("guest");
		expect(row.redeemedAt).toBeInstanceOf(Date);
		expect(service.listPending("b", "owner")).toEqual([]);
	});

	it("is single use", () => {
		const { token } = service.create("b", "owner", "owner", { role: "editor" });
		service.redeem(token, "guest");
		expect(() => service.redeem(token, "other")).toThrow(
			expect.objectContaining({ status: 410 }),
		);
		expect(
			db
				.select()
				.from(schema.budgetMember)
				.where(eq(schema.budgetMember.userId, "other"))
				.all(),
		).toEqual([]);
	});

	it("rejects an expired invite after 14 days", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		const { token } = service.create("b", "owner", "owner", { role: "editor" });
		vi.setSystemTime(new Date("2026-01-14T23:59:59Z"));
		expect(service.listPending("b", "owner")).toHaveLength(1);
		vi.setSystemTime(new Date("2026-01-15T00:00:01Z"));
		expect(service.listPending("b", "owner")).toEqual([]);
		expect(() => service.redeem(token, "guest")).toThrow(
			expect.objectContaining({ status: 410 }),
		);
	});

	it("rejects a revoked invite", () => {
		const { invite, token } = service.create("b", "owner", "owner", {
			role: "editor",
		});
		expect(() => service.revoke("b", invite.id, "editor")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		service.revoke("b", invite.id, "owner");
		expect(service.listPending("b", "owner")).toEqual([]);
		expect(() => service.redeem(token, "guest")).toThrow(
			expect.objectContaining({ status: 410 }),
		);
	});

	it("scopes revoke to its Budget and refuses a redeemed invite", () => {
		const { invite, token } = service.create("b", "owner", "owner", {
			role: "editor",
		});
		expect(() => service.revoke("b2", invite.id, "owner")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		service.redeem(token, "guest");
		expect(() => service.revoke("b", invite.id, "owner")).toThrow(
			expect.objectContaining({ status: 409 }),
		);
	});

	it("rejects an unknown token without leaking why", () => {
		expect(() => service.redeem("nope", "guest")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});

	it("keeps the invite unspent when the user is already a member", () => {
		const { token } = service.create("b", "owner", "owner", { role: "viewer" });
		expect(() => service.redeem(token, "owner")).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		expect(service.listPending("b", "owner")).toHaveLength(1);
		expect(
			db
				.select()
				.from(schema.budgetMember)
				.where(eq(schema.budgetMember.userId, "owner"))
				.get(),
		).toMatchObject({ role: "owner" });
	});
});
