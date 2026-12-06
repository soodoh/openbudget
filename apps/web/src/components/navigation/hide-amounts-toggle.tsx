import { Eye, EyeOff } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { Button } from "@/components/ui/button";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";

export function HideAmountsToggle({
	pressed,
	saving,
	onToggle,
}: {
	pressed: boolean;
	saving: boolean;
	onToggle: () => void;
}) {
	const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
		if (
			saving ||
			event.defaultPrevented ||
			event.repeat ||
			event.isComposing ||
			!event.altKey ||
			!event.shiftKey ||
			event.ctrlKey ||
			event.metaKey ||
			(event.key.toLowerCase() !== "h" && event.code !== "KeyH")
		)
			return;
		event.preventDefault();
		onToggle();
	});
	useEffect(() => {
		globalThis.addEventListener("keydown", handleShortcut);
		return () => globalThis.removeEventListener("keydown", handleShortcut);
	}, []);

	const Icon = pressed ? EyeOff : Eye;
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						variant="ghost"
						size="icon"
						className="size-8 aria-pressed:bg-accent"
						aria-label="Hide Amounts"
						aria-keyshortcuts="Alt+Shift+H"
						aria-pressed={pressed}
						aria-disabled={saving}
						// Don't blur (and commit) an inline amount draft before masking it.
						onPointerDown={(event) => {
							if (!pressed && event.button === 0) event.preventDefault();
						}}
						onClick={onToggle}
					/>
				}
			>
				<Icon aria-hidden="true" />
			</TooltipTrigger>
			<TooltipContent>
				{pressed
					? "Show amounts in Plan, Accounts, and Reflect"
					: "Hide amounts in Plan, Accounts, and Reflect"}
				{" (Alt+Shift+H)"}
			</TooltipContent>
		</Tooltip>
	);
}
