import { HideAmountsToggle } from "@/components/navigation/hide-amounts-toggle";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
	HideAmountsProvider,
	useHideAmountsPreference,
} from "@/lib/hide-amounts";

export function AmountsWorkspace({ children }: { children: React.ReactNode }) {
	const { hideAmounts, saving, toggle } = useHideAmountsPreference(false);
	return (
		<TooltipProvider>
			<HideAmountsProvider hideAmounts={hideAmounts}>
				<HideAmountsToggle
					pressed={hideAmounts}
					saving={saving}
					onToggle={() => void toggle()}
				/>
				{children}
			</HideAmountsProvider>
		</TooltipProvider>
	);
}
