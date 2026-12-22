import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import type { BudgetSummary } from "../../src/lib/contracts/budget";
import type { BudgetMode } from "../../src/lib/contracts/common";
import type {
	AccountSummary,
	CreateAccountInput,
	CreateTransactionInput,
	TransactionDto,
} from "../../src/lib/contracts/ledger";
import { VISUAL_DISABLE_MOTION_CSS } from "../../visual-browser-options.mjs";

export const DEFAULT_VISUAL_NOW = "2026-06-15T12:00:00Z";

export type VisualTheme = "light" | "dark";

/**
 * Installs a deterministic Playwright clock fixed at `time` before navigation
 * while allowing timers and `requestAnimationFrame` to run normally.
 */
export async function installVisualClock(
	page: Page,
	time: string | Date = DEFAULT_VISUAL_NOW,
): Promise<void> {
	await page.clock.install({ time });
	await page.clock.setFixedTime(time);
}

const VISUAL_STYLE_ID = "openbudget-visual-freeze";

/** Injects the motion-freezing stylesheet idempotently so transitions/carets never race captures. */
export async function disableVisualMotion(page: Page): Promise<void> {
	await page.evaluate(
		({ styleId, css }) => {
			if (document.getElementById(styleId)) {
				return;
			}
			const style = document.createElement("style");
			style.id = styleId;
			style.textContent = css;
			document.head.append(style);
		},
		{ styleId: VISUAL_STYLE_ID, css: VISUAL_DISABLE_MOTION_CSS },
	);
}

/** Switches the rendered page theme class and settles fonts and animation frames. */
export async function setVisualPageTheme(
	page: Page,
	theme: VisualTheme,
): Promise<void> {
	await page.evaluate((nextTheme) => {
		const root = document.documentElement;
		root.classList.remove("dark", "light");
		root.classList.add(nextTheme);
	}, theme);
	await settleVisualPage(page);
}

/**
 * Waits for network/DOM readiness, bundled Geist Variable fonts, images, and
 * two animation frames before taking a screenshot.
 */
export async function settleVisualPage(page: Page): Promise<void> {
	await page.waitForLoadState("load");
	await disableVisualMotion(page);
	await page.evaluate(async () => {
		await document.fonts.ready;
		const images = Array.from(document.querySelectorAll("img"));
		await Promise.all(images.map((image) => image.decode().catch(() => {})));
		await new Promise<void>((resolve) => {
			requestAnimationFrame(() => {
				requestAnimationFrame(() => resolve());
			});
		});
	});
}

export interface SeedVisualUserOptions {
	readonly name?: string;
	readonly email?: string;
	readonly password?: string;
	readonly theme?: VisualTheme;
	readonly hideAmounts?: boolean;
	readonly differentiateWithoutColor?: boolean;
}

export interface VisualApiClient {
	readonly user: {
		readonly name: string;
		readonly email: string;
		readonly password: string;
	};
	request<T = unknown>(
		path: string,
		options?: {
			readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
			readonly body?: unknown;
			readonly expectedStatus?: number;
		},
	): Promise<T>;
	setTheme(theme: VisualTheme): Promise<void>;
	setHideAmounts(hideAmounts: boolean): Promise<void>;
	setDifferentiateWithoutColor(enabled: boolean): Promise<void>;
	createBudget(input: {
		readonly name: string;
		readonly currency?: string;
		readonly template?: "blank" | "standard";
		readonly mode?: BudgetMode;
	}): Promise<BudgetSummary>;
	/** `openingDate` defaults to the day of `DEFAULT_VISUAL_NOW`, not the server's today. */
	createAccount(
		budgetId: string,
		input: CreateAccountInput,
	): Promise<AccountSummary>;
	createCategoryGroup(
		budgetId: string,
		input: { readonly name: string },
	): Promise<{ readonly id: string; readonly name: string }>;
	createCategory(
		budgetId: string,
		input: { readonly groupId: string; readonly name: string },
	): Promise<{ readonly id: string; readonly name: string }>;
	assignCategory(
		budgetId: string,
		input: {
			readonly categoryId: string;
			readonly month: string;
			readonly amount: number;
		},
	): Promise<void>;
	createTransaction(
		budgetId: string,
		input: CreateTransactionInput,
	): Promise<TransactionDto>;
}

/** Sign-ups and sign-ins share Better Auth's production limit of 3 per 10 seconds. */
const MAX_RATE_LIMITED_ATTEMPTS = 5;

const seededUserCounts = new WeakMap<TestInfo, number>();

/**
 * The sidebar shows the email, so it must be the same on every run. It must
 * also differ between tests and projects, which share one server.
 */
function defaultVisualEmail(): string {
	const info = test.info();
	const count = (seededUserCounts.get(info) ?? 0) + 1;
	seededUserCounts.set(info, count);
	return `visual-${info.testId}-${count}@example.test`;
}

/** Waits out a 429, extending the test timeout by the time spent waiting. */
async function waitForRateLimit(retryAfter: string | undefined): Promise<void> {
	const waitMs = (Number(retryAfter) || 10) * 1000;
	const { timeout } = test.info();
	if (timeout > 0) {
		test.setTimeout(timeout + waitMs);
	}
	await delay(waitMs);
}

/**
 * Signs up a fresh authenticated user via HTTP APIs on `page.context().request`
 * so the session cookie is immediately present for `page.goto(...)`, and returns
 * a typed seeding client for budgets, accounts, categories, and transactions.
 */
export async function createAuthenticatedVisualUser(
	page: Page,
	baseURL: string,
	options: SeedVisualUserOptions = {},
): Promise<VisualApiClient> {
	const name = options.name ?? "Visual Test User";
	const email = options.email ?? defaultVisualEmail();
	const password = options.password ?? `VisualPass-${randomUUID()}`;
	const origin = new URL(baseURL).origin;
	const apiRequest = page.context().request;

	async function request<T = unknown>(
		path: string,
		{
			method = "GET",
			body,
			expectedStatus = 200,
		}: {
			readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
			readonly body?: unknown;
			readonly expectedStatus?: number;
		} = {},
	): Promise<T> {
		const send = () =>
			apiRequest.fetch(`${origin}${path}`, {
				method,
				headers: {
					Origin: origin,
					...(body === undefined ? {} : { "Content-Type": "application/json" }),
				},
				data: body === undefined ? undefined : JSON.stringify(body),
			});
		let response = await send();
		for (
			let attempt = 1;
			response.status() === 429 &&
			expectedStatus !== 429 &&
			attempt < MAX_RATE_LIMITED_ATTEMPTS;
			attempt++
		) {
			await waitForRateLimit(response.headers()["x-retry-after"]);
			response = await send();
		}
		expect(
			response.status(),
			`${method} ${path} -> ${await response.text()}`,
		).toBe(expectedStatus);
		const contentType = response.headers()["content-type"] ?? "";
		if (contentType.includes("application/json")) {
			return (await response.json()) as T;
		}
		return undefined as T;
	}

	await request("/api/auth/sign-up/email", {
		method: "POST",
		body: { name, email, password },
		expectedStatus: 200,
	});

	if (options.theme) {
		await request("/api/settings/theme", {
			method: "PUT",
			body: { theme: options.theme },
		});
	}
	if (options.hideAmounts !== undefined) {
		await request("/api/settings/hide-amounts", {
			method: "PUT",
			body: { hideAmounts: options.hideAmounts },
		});
	}
	if (options.differentiateWithoutColor !== undefined) {
		await request("/api/settings/differentiate-without-color", {
			method: "PUT",
			body: {
				differentiateWithoutColor: options.differentiateWithoutColor,
			},
		});
	}

	return {
		user: { name, email, password },
		request,
		async setTheme(theme) {
			await request("/api/settings/theme", {
				method: "PUT",
				body: { theme },
			});
		},
		async setHideAmounts(hideAmounts) {
			await request("/api/settings/hide-amounts", {
				method: "PUT",
				body: { hideAmounts },
			});
		},
		async setDifferentiateWithoutColor(differentiateWithoutColor) {
			await request("/api/settings/differentiate-without-color", {
				method: "PUT",
				body: { differentiateWithoutColor },
			});
		},
		createBudget(input) {
			return request<BudgetSummary>("/api/budgets", {
				method: "POST",
				body: { currency: "USD", ...input },
				expectedStatus: 201,
			});
		},
		createAccount(budgetId, input) {
			return request<AccountSummary>(`/api/budgets/${budgetId}/accounts`, {
				method: "POST",
				body: {
					...input,
					openingDate: input.openingDate ?? DEFAULT_VISUAL_NOW.slice(0, 10),
				},
				expectedStatus: 201,
			});
		},
		createCategoryGroup(budgetId, input) {
			return request<{ id: string; name: string }>(
				`/api/budgets/${budgetId}/categories/groups`,
				{
					method: "POST",
					body: input,
					expectedStatus: 201,
				},
			);
		},
		createCategory(budgetId, input) {
			return request<{ id: string; name: string }>(
				`/api/budgets/${budgetId}/categories`,
				{
					method: "POST",
					body: input,
					expectedStatus: 201,
				},
			);
		},
		async assignCategory(budgetId, input) {
			await request(`/api/budgets/${budgetId}/grid/assign`, {
				method: "PUT",
				body: input,
			});
		},
		createTransaction(budgetId, input) {
			return request<TransactionDto>(`/api/budgets/${budgetId}/transactions`, {
				method: "POST",
				body: input,
				expectedStatus: 201,
			});
		},
	};
}
