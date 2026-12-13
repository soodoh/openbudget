import { afterEach, describe, expect, it, vi } from "vitest";
import {
	openPlaidLink,
	openTellerConnect,
} from "@/components/settings/provider-widgets";

interface FakeScript {
	src: string;
	async: boolean;
	onload: (() => void) | null;
	onerror: (() => void) | null;
	remove: () => void;
}

function stubDom(onAppend: (script: FakeScript) => void) {
	const scripts: FakeScript[] = [];
	const fakeDocument = {
		querySelector: (selector: string) => {
			const match = /^script\[src="([^"]+)"\]$/.exec(selector);
			if (!match) return null;
			return scripts.find((entry) => entry.src === match[1]) ?? null;
		},
		createElement: (tag: string) => {
			expect(tag).toBe("script");
			const script: FakeScript = {
				src: "",
				async: false,
				onload: null,
				onerror: null,
				remove: () => {
					const idx = scripts.indexOf(script);
					if (idx >= 0) scripts.splice(idx, 1);
				},
			};
			return script;
		},
		head: {
			appendChild: (script: FakeScript) => {
				scripts.push(script);
				onAppend(script);
				return script;
			},
		},
	};
	const fakeWindow: Record<string, unknown> = {};
	vi.stubGlobal("document", fakeDocument);
	vi.stubGlobal("window", fakeWindow);
	return { scripts, fakeWindow };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("provider-widgets external script loader", () => {
	it("removes a failed Teller Connect <script> on onerror so a retry loads cleanly", async () => {
		let attempts = 0;
		const { scripts, fakeWindow } = stubDom((script) => {
			attempts += 1;
			if (attempts === 1) {
				queueMicrotask(() => script.onerror?.());
				return;
			}
			queueMicrotask(() => {
				fakeWindow.TellerConnect = {
					setup: (config: { onSuccess: (payload: unknown) => void }) => ({
						open: () =>
							config.onSuccess({
								accessToken: "tok_recovered",
								enrollment: {
									id: "enr_recovered",
									institution: { name: "Chase" },
								},
							}),
					}),
				};
				script.onload?.();
			});
		});

		await expect(
			openTellerConnect({
				applicationId: "app_1",
				environment: "development",
			}),
		).rejects.toThrow(/Unable to load Teller Connect/);
		expect(scripts).toEqual([]);

		const result = await openTellerConnect({
			applicationId: "app_1",
			environment: "development",
		});
		expect(attempts).toBe(2);
		expect(result).toEqual({
			accessToken: "tok_recovered",
			enrollmentId: "enr_recovered",
			institutionName: "Chase",
		});
	});

	it("removes a failed Plaid Link <script> on onerror so a retry loads cleanly", async () => {
		let attempts = 0;
		const { scripts, fakeWindow } = stubDom((script) => {
			attempts += 1;
			if (attempts === 1) {
				queueMicrotask(() => script.onerror?.());
				return;
			}
			queueMicrotask(() => {
				fakeWindow.Plaid = {
					create: (config: {
						onSuccess: (token: string, meta: unknown) => void;
					}) => ({
						open: () =>
							config.onSuccess("public-recovered", {
								institution: { name: "Royal Bank" },
							}),
					}),
				};
				script.onload?.();
			});
		});

		await expect(openPlaidLink("link-tok-1")).rejects.toThrow(
			/Unable to load Plaid Link/,
		);
		expect(scripts).toEqual([]);

		const result = await openPlaidLink("link-tok-1");
		expect(attempts).toBe(2);
		expect(result).toEqual({
			publicToken: "public-recovered",
			institutionName: "Royal Bank",
		});
	});
});
