import { z } from "zod";
import type { BuiltInFocusedView, ForecastBuiltInFocusedView } from "./common";

export type FocusedViewSelection = BuiltInFocusedView | { savedViewId: string };
export type ForecastFocusedViewSelection =
	| ForecastBuiltInFocusedView
	| { savedViewId: string };

export interface SavedFocusedView {
	id: string;
	name: string;
	categoryIds: string[];
}

export const FOCUSED_VIEW_NAME_MAX_LENGTH = 100;

export const saveFocusedViewInput = z.object({
	name: z.string().trim().min(1).max(FOCUSED_VIEW_NAME_MAX_LENGTH),
	categoryIds: z.array(z.string().min(1)),
});

export type SaveFocusedViewInput = z.infer<typeof saveFocusedViewInput>;

export const reorderFocusedViewsInput = z.object({
	viewIds: z.array(z.string().min(1)),
});
