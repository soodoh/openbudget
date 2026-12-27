import { describe, expect, it } from "vitest";
import {
	enabledSocialProviders,
	socialProviders,
} from "@/lib/social-providers";
import { testConfig } from "../test-config";

const google = { clientId: "google-id", clientSecret: "google-secret" };
const github = { clientId: "github-id", clientSecret: "github-secret" };

describe("social sign-in providers", () => {
	it("enables neither provider when none is configured", () => {
		const config = testConfig();

		expect(enabledSocialProviders(config)).toEqual({
			google: false,
			github: false,
		});
		expect(socialProviders(config)).toEqual({});
	});

	it("enables only the configured provider", () => {
		expect(enabledSocialProviders(testConfig({ google }))).toEqual({
			google: true,
			github: false,
		});
		expect(enabledSocialProviders(testConfig({ github }))).toEqual({
			google: false,
			github: true,
		});
		expect(socialProviders(testConfig({ github }))).toEqual({ github });
	});

	it("enables both configured providers without exposing their credentials", () => {
		const config = testConfig({ google, github });

		expect(enabledSocialProviders(config)).toStrictEqual({
			google: true,
			github: true,
		});
		expect(socialProviders(config)).toEqual({ google, github });
	});
});
