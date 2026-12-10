import { z } from "zod";
import { UserSettingsService } from "@/lib/services/user-settings-service";
import { ApiV1Error, dataEnvelope, defineUserEndpoint } from "../endpoint";

export const getUser = defineUserEndpoint(
	{
		method: "GET",
		path: "/user",
		operationId: "getUser",
		summary: "Get the token owner",
		tag: "User",
		access: "read",
		errors: { 404: "The token owner's account no longer exists" },
		response: dataEnvelope(
			z.object({
				id: z.string(),
				name: z.string(),
				email: z.string(),
				image: z.string().nullable(),
			}),
		),
	},
	({ db, token }) => {
		const profile = new UserSettingsService(db).getProfile(token.userId);
		if (!profile) throw new ApiV1Error(404, "not_found", "User not found");
		return { data: profile };
	},
);
