import { vi } from "vitest";
import { HideAmountsToggle } from "@/components/navigation/hide-amounts-toggle";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
	HideAmountsProvider,
	useHideAmountsPreference,
} from "@/lib/hide-amounts";

export function stubAmountsWorkspaceFetch(
	fetch: (url: string, init?: RequestInit) => Promise<Response>,
) {
	vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
		if (url === "/api/settings/hide-amounts" && init?.method === "PUT")
			return Promise.resolve(Response.json({}));
		return fetch(url, init);
	});
}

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
