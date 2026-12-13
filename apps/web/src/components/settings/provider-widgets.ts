import {
	TELLER_CONNECT_PRODUCTS,
	type TellerConnectProduct,
} from "@/lib/contracts/bank-sync";
import type { TellerEnvironment } from "@/lib/contracts/common";

const TELLER_CONNECT_SCRIPT_URL = "https://cdn.teller.io/connect/connect.js";
const PLAID_LINK_SCRIPT_URL =
	"https://cdn.plaid.com/link/v2/stable/link-initialize.js";

interface TellerEnrollmentCallback {
	accessToken?: string;
	enrollment?: {
		id?: string;
		institution?: {
			name?: string | null;
		} | null;
	};
}

interface TellerConnectInstance {
	open(): void;
}

interface TellerConnectGlobal {
	setup(config: {
		applicationId: string;
		environment: TellerEnvironment;
		products: TellerConnectProduct[];
		enrollmentId?: string;
		onSuccess: (enrollment: TellerEnrollmentCallback) => void;
		onExit?: () => void;
		onFailure?: (failure: { message?: string }) => void;
	}): TellerConnectInstance;
}

interface PlaidMetadataCallback {
	institution?: {
		name?: string | null;
		institution_id?: string | null;
	} | null;
}

interface PlaidExitError {
	display_message?: string | null;
	error_message?: string | null;
	error_code?: string | null;
}

interface PlaidLinkHandler {
	open(): void;
	destroy?: () => void;
}

interface PlaidGlobal {
	create(config: {
		token: string;
		onSuccess: (publicToken: string, metadata?: PlaidMetadataCallback) => void;
		onExit?: (
			error: PlaidExitError | null | undefined,
			metadata?: PlaidMetadataCallback,
		) => void;
	}): PlaidLinkHandler;
}

declare global {
	interface Window {
		TellerConnect?: TellerConnectGlobal;
		Plaid?: PlaidGlobal;
	}
}

const scriptPromises = new Map<string, Promise<void>>();

function evictExternalScript(url: string): void {
	scriptPromises.delete(url);
	document.querySelector<HTMLScriptElement>(`script[src="${url}"]`)?.remove();
}

function loadExternalScript(url: string, label: string): Promise<void> {
	const existing = scriptPromises.get(url);
	if (existing) return existing;
	const promise = new Promise<void>((resolve, reject) => {
		const found = document.querySelector<HTMLScriptElement>(
			`script[src="${url}"]`,
		);
		if (found) {
			resolve();
			return;
		}
		const script = document.createElement("script");
		script.src = url;
		script.async = true;
		script.onload = () => resolve();
		script.onerror = () => {
			scriptPromises.delete(url);
			script.remove();
			reject(
				new Error(`Unable to load ${label}. Check your internet connection.`),
			);
		};
		document.head.appendChild(script);
	});
	scriptPromises.set(url, promise);
	return promise;
}

export interface TellerConnectResult {
	accessToken: string;
	enrollmentId: string;
	institutionName: string | null;
}

export async function openTellerConnect(options: {
	applicationId: string;
	environment: TellerEnvironment;
	enrollmentId?: string;
}): Promise<TellerConnectResult | null> {
	if (!window.TellerConnect) {
		await loadExternalScript(TELLER_CONNECT_SCRIPT_URL, "Teller Connect");
	}
	const sdk = window.TellerConnect;
	if (!sdk) {
		evictExternalScript(TELLER_CONNECT_SCRIPT_URL);
		throw new Error("Teller Connect failed to initialize in this browser.");
	}
	return new Promise<TellerConnectResult | null>((resolve, reject) => {
		let settled = false;
		const instance = sdk.setup({
			applicationId: options.applicationId,
			environment: options.environment,
			products: [...TELLER_CONNECT_PRODUCTS],
			...(options.enrollmentId ? { enrollmentId: options.enrollmentId } : {}),
			onSuccess(payload) {
				if (settled) return;
				settled = true;
				const accessToken = payload?.accessToken?.trim();
				const enrollmentId =
					payload?.enrollment?.id?.trim() ?? options.enrollmentId?.trim();
				if (!accessToken || !enrollmentId) {
					reject(
						new Error(
							"Teller Connect did not return an access token and enrollment ID.",
						),
					);
					return;
				}
				resolve({
					accessToken,
					enrollmentId,
					institutionName:
						payload?.enrollment?.institution?.name?.trim() || null,
				});
			},
			onExit() {
				if (settled) return;
				settled = true;
				resolve(null);
			},
			onFailure(failure) {
				if (settled) return;
				settled = true;
				reject(
					new Error(
						failure?.message?.trim() ||
							"Teller Connect reported an enrollment failure.",
					),
				);
			},
		});
		instance.open();
	});
}

export interface PlaidLinkResult {
	publicToken: string;
	institutionName: string | null;
}

export async function openPlaidLink(
	linkToken: string,
): Promise<PlaidLinkResult | null> {
	if (!window.Plaid) {
		await loadExternalScript(PLAID_LINK_SCRIPT_URL, "Plaid Link");
	}
	const sdk = window.Plaid;
	if (!sdk) {
		evictExternalScript(PLAID_LINK_SCRIPT_URL);
		throw new Error("Plaid Link failed to initialize in this browser.");
	}
	return new Promise<PlaidLinkResult | null>((resolve, reject) => {
		let settled = false;
		let handler: PlaidLinkHandler | null = null;
		const cleanup = () => {
			handler?.destroy?.();
		};
		handler = sdk.create({
			token: linkToken,
			onSuccess(publicToken, metadata) {
				if (settled) return;
				settled = true;
				cleanup();
				resolve({
					publicToken,
					institutionName: metadata?.institution?.name?.trim() || null,
				});
			},
			onExit(err) {
				if (settled) return;
				settled = true;
				cleanup();
				if (err) {
					reject(
						new Error(
							err.display_message?.trim() ||
								err.error_message?.trim() ||
								"Plaid Link exited with an error.",
						),
					);
					return;
				}
				resolve(null);
			},
		});
		handler.open();
	});
}
