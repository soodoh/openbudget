import { budgetMarketDataSetting } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	type MarketDataSettings,
	updateFrankfurterSettingsInputSchema,
} from "@/lib/contracts/market-data";
import { readBudgetFrankfurterBaseUrl } from "@/lib/market-data/market-data-settings";
import { normalizeHttpsBaseUrl } from "@/lib/net/https-base-url";
import {
	assertPublicHttpsUrl,
	type LookupFn,
	UnsafeUrlError,
} from "@/lib/net/ssrf";
import {
	type DbExecutor,
	ledgerInput,
	requireBudget,
	ServiceError,
} from "./payee-service";

export interface MarketDataSettingsServiceOptions {
	instanceFrankfurterBaseUrl: () => string;
	/** DNS for the SSRF check of a custom Frankfurter server. */
	lookup?: LookupFn;
}

const INVALID_FRANKFURTER_URL =
	"The Frankfurter server must be an https:// URL without credentials, query or fragment";

/** A budget's Market Data settings. Only the Owner changes them. */
export class MarketDataSettingsService {
	constructor(
		private readonly db: DbExecutor,
		private readonly options: MarketDataSettingsServiceOptions,
	) {}

	get(budgetId: string, actorRole: BudgetRole): MarketDataSettings {
		requireBudget(this.db, budgetId);
		const customBaseUrl = readBudgetFrankfurterBaseUrl(this.db, budgetId);
		const instanceBaseUrl = this.options.instanceFrankfurterBaseUrl();
		return {
			frankfurter: {
				customBaseUrl,
				instanceBaseUrl,
				effectiveBaseUrl: customBaseUrl ?? instanceBaseUrl,
			},
			permissions: { canConfigure: actorRole === "owner" },
		};
	}

	/**
	 * Points the budget at its own Frankfurter server, or back at the
	 * instance's with `baseUrl: null`. The server must be public HTTPS: a
	 * private, loopback or otherwise reserved address is refused with 422.
	 */
	async updateFrankfurter(
		budgetId: string,
		input: unknown,
		actorRole: BudgetRole,
	): Promise<MarketDataSettings> {
		requireBudget(this.db, budgetId);
		if (actorRole !== "owner") {
			throw new ServiceError(
				403,
				"Only the budget Owner can change Market Data settings",
			);
		}
		const { baseUrl } = ledgerInput(
			updateFrankfurterSettingsInputSchema,
			input,
		);
		let frankfurterBaseUrl: string | null = null;
		if (baseUrl !== null) {
			frankfurterBaseUrl = normalizeHttpsBaseUrl(baseUrl);
			if (frankfurterBaseUrl === null) {
				throw new ServiceError(422, INVALID_FRANKFURTER_URL);
			}
			try {
				await assertPublicHttpsUrl(frankfurterBaseUrl, this.options.lookup);
			} catch (error) {
				if (error instanceof UnsafeUrlError) {
					throw new ServiceError(422, error.message);
				}
				throw error;
			}
		}
		this.db
			.insert(budgetMarketDataSetting)
			.values({ budgetId, frankfurterBaseUrl })
			.onConflictDoUpdate({
				target: budgetMarketDataSetting.budgetId,
				set: { frankfurterBaseUrl, updatedAt: new Date() },
			})
			.run();
		return this.get(budgetId, actorRole);
	}
}
