import { z } from "zod";

export const setStarredAccountInput = z.object({
	accountId: z.string().min(1),
	starred: z.boolean(),
});

export type SetStarredAccountInput = z.infer<typeof setStarredAccountInput>;
