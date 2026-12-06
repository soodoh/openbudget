import { Eye, EyeOff } from "lucide-react";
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
					? "Show amounts in Plan and Accounts"
					: "Hide amounts in Plan and Accounts"}
			</TooltipContent>
		</Tooltip>
	);
}
