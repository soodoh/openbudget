import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { db } from "../db";
import { auth } from "./auth";
import { UserSettingsService } from "./services/user-settings-service";

const settingsService = new UserSettingsService(db);

export const getSession = createServerFn({ method: "GET" }).handler(
	async () => {
		const headers = getRequestHeaders() as Headers;
		const session = await auth.api.getSession({
			headers: headers,
		});
		if (!session) return null;
		const { id, name, email, image } = session.user;
		return {
			user: { id, name, email, image: image ?? undefined },
			hideAmounts: settingsService.getHideAmounts(id),
		};
	},
);

export const getUserTheme = createServerFn({ method: "GET" }).handler(
	async () => {
		const headers = getRequestHeaders() as Headers;
		const session = await auth.api.getSession({
			headers: headers,
		});
		if (!session) {
			return "system";
		}
		return settingsService.getTheme(session.user.id);
	},
);
