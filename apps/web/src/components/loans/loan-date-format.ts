import type { Month } from "@/lib/contracts/common";

const SHORT_MONTH_NAMES = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

export function formatMonthLabel(month: Month | null): string {
	if (!month) return "30+ yrs";
	const [yearStr, monthStr] = month.split("-");
	const idx = Number.parseInt(monthStr ?? "1", 10) - 1;
	const label = SHORT_MONTH_NAMES[idx] ?? monthStr;
	return `${label} ${yearStr}`;
}
