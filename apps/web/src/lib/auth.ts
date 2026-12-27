import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getConfig } from "@/server/config";
import { db } from "../db";
import { socialProviders } from "./social-providers";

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
