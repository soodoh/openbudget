import { z } from "zod";
import type { BuiltInFocusedView } from "./common";

export type FocusedViewSelection = BuiltInFocusedView | { savedViewId: string };

export interface SavedFocusedView {
	id: string;
	name: string;
	categoryIds: string[];
}

export const saveFocusedViewInput = z.object({
	name: z.string().trim().min(1).max(100),
	categoryIds: z.array(z.string().min(1)),
});

export type SaveFocusedViewInput = z.infer<typeof saveFocusedViewInput>;

export const reorderFocusedViewsInput = z.object({
	viewIds: z.array(z.string().min(1)),
});
