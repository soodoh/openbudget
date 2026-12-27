import type { AppConfig } from "@/server/config";

export type SocialProvider = "google" | "github";

interface ProviderCredentials {
	clientId: string;
	clientSecret: string;
}

/** Which sign-in buttons to offer: safe to send to a signed-out visitor. */
export type EnabledSocialProviders = Readonly<Record<SocialProvider, boolean>>;

/** Only providers whose client ID and secret are both configured. */
export function socialProviders({
	google,
	github,
	secrets,
}: AppConfig): Partial<Record<SocialProvider, ProviderCredentials>> {
	const providers: Partial<Record<SocialProvider, ProviderCredentials>> = {};
	const googleSecret = secrets.getGoogleClientSecret();
	if (google && googleSecret) {
		providers.google = {
			clientId: google.clientId,
			clientSecret: googleSecret,
		};
	}
	const githubSecret = secrets.getGithubClientSecret();
	if (github && githubSecret) {
		providers.github = {
			clientId: github.clientId,
			clientSecret: githubSecret,
		};
	}
	return providers;
}

export function enabledSocialProviders(
	config: AppConfig,
): EnabledSocialProviders {
	const providers = socialProviders(config);
	return {
		google: providers.google !== undefined,
		github: providers.github !== undefined,
	};
}
