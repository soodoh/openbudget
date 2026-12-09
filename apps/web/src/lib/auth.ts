import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { type AppConfig, getConfig } from "@/server/config";
import { db } from "../db";

interface ProviderCredentials {
	clientId: string;
	clientSecret: string;
}

/** Only providers whose client ID and secret are both configured. */
function socialProviders({ google, github, secrets }: AppConfig) {
	const providers: {
		google?: ProviderCredentials;
		github?: ProviderCredentials;
	} = {};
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

const config = getConfig();

export const auth = betterAuth({
	secret: config.secrets.getBetterAuthSecret(),
	baseURL: config.origin,
	database: drizzleAdapter(db, { provider: "sqlite" }),
	emailAndPassword: { enabled: true },
	socialProviders: socialProviders(config),
	session: {
		expiresIn: 60 * 60 * 24 * 7,
		updateAge: 60 * 60 * 24,
	},
});
