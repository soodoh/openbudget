import { z } from "zod";

/** A budget's Market Data settings, as `Settings > Market Data` shows them. */
export interface MarketDataSettings {
	frankfurter: {
		/** The budget's own Frankfurter server, or null to use the instance's. */
		customBaseUrl: string | null;
		instanceBaseUrl: string;
		/** The server FX rates for this budget are fetched from. */
		effectiveBaseUrl: string;
	};
	permissions: {
		/** Only the budget Owner changes Market Data settings. */
		canConfigure: boolean;
	};
}

/** `baseUrl: null` resets the budget to the instance's Frankfurter server. */
export const updateFrankfurterSettingsInputSchema = z.object({
	baseUrl: z.string().trim().min(1).max(2048).nullable(),
});

export type UpdateFrankfurterSettingsInput = z.input<
	typeof updateFrankfurterSettingsInputSchema
>;
