import { createAuthClient } from "better-auth/react";

/**
 * The browser calls auth on the origin it was served from, so one published
 * image works at any host name. The build-time URL only applies where there is
 * no page origin (server-side rendering), with localhost as the last resort.
 */
export function resolveAuthBaseUrl(
	configuredUrl?: string,
	locationOrigin?: string,
): string {
	return String(locationOrigin ?? configuredUrl ?? "http://localhost:3000");
}

const envVars = (import.meta as { env: Record<string, string | undefined> })
	.env;

export const authClient = createAuthClient({
	baseURL: resolveAuthBaseUrl(
		envVars.VITE_BETTER_AUTH_URL,
		globalThis.location?.origin,
	),
});
