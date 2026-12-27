import { createServerFn } from "@tanstack/react-start";
import { getConfig } from "@/server/config";
import { enabledSocialProviders } from "./social-providers";

/** Readable while signed out, so it returns booleans only, never credentials. */
export const getEnabledSocialProviders = createServerFn({
	method: "GET",
}).handler(async () => enabledSocialProviders(getConfig()));
