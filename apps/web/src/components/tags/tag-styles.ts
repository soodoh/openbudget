import {
	TAG_COLOR_LABELS,
	TAG_COLORS,
	type TagColor,
} from "@/lib/contracts/common";

export interface TagColorStyle {
	readonly value: TagColor;
	readonly label: string;
	readonly dotClass: string;
	readonly pillClass: string;
}

export const TAG_COLOR_STYLES: Record<TagColor, TagColorStyle> = {
	red: {
		value: "red",
		label: TAG_COLOR_LABELS.red,
		dotClass: "bg-red-500",
		pillClass:
			"border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300",
	},
	orange: {
		value: "orange",
		label: TAG_COLOR_LABELS.orange,
		dotClass: "bg-orange-500",
		pillClass:
			"border-orange-200 bg-orange-50 text-orange-700 dark:border-orange-900/60 dark:bg-orange-950/50 dark:text-orange-300",
	},
	yellow: {
		value: "yellow",
		label: TAG_COLOR_LABELS.yellow,
		dotClass: "bg-yellow-500",
		pillClass:
			"border-yellow-200 bg-yellow-50 text-yellow-800 dark:border-yellow-900/60 dark:bg-yellow-950/50 dark:text-yellow-300",
	},
	green: {
		value: "green",
		label: TAG_COLOR_LABELS.green,
		dotClass: "bg-green-500",
		pillClass:
			"border-green-200 bg-green-50 text-green-700 dark:border-green-900/60 dark:bg-green-950/50 dark:text-green-300",
	},
	teal: {
		value: "teal",
		label: TAG_COLOR_LABELS.teal,
		dotClass: "bg-teal-500",
		pillClass:
			"border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-900/60 dark:bg-teal-950/50 dark:text-teal-300",
	},
	blue: {
		value: "blue",
		label: TAG_COLOR_LABELS.blue,
		dotClass: "bg-blue-500",
		pillClass:
			"border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300",
	},
	purple: {
		value: "purple",
		label: TAG_COLOR_LABELS.purple,
		dotClass: "bg-purple-500",
		pillClass:
			"border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/50 dark:text-purple-300",
	},
	pink: {
		value: "pink",
		label: TAG_COLOR_LABELS.pink,
		dotClass: "bg-pink-500",
		pillClass:
			"border-pink-200 bg-pink-50 text-pink-700 dark:border-pink-900/60 dark:bg-pink-950/50 dark:text-pink-300",
	},
	slate: {
		value: "slate",
		label: TAG_COLOR_LABELS.slate,
		dotClass: "bg-slate-500",
		pillClass:
			"border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300",
	},
};

export const TAG_COLOR_OPTIONS: readonly TagColorStyle[] = TAG_COLORS.map(
	(color) => TAG_COLOR_STYLES[color],
);

export function getTagColorStyle(color: TagColor): TagColorStyle {
	return TAG_COLOR_STYLES[color] ?? TAG_COLOR_STYLES.slate;
}
