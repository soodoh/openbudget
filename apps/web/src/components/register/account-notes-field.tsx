import type * as React from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface AccountNotesFieldProps {
	id: string;
	value: string;
	onChange: (value: string) => void;
	rows?: number;
	disabled?: boolean;
	placeholder?: string;
	headerAction?: React.ReactNode;
	labelClassName?: string;
	className?: string;
}

export function AccountNotesField({
	id,
	value,
	onChange,
	rows = 2,
	disabled = false,
	placeholder = "Optional notes (e.g., property address, VIN, appraisal details)",
	headerAction,
	labelClassName,
	className,
}: AccountNotesFieldProps) {
	return (
		<div className={cn("space-y-1.5", className)}>
			{headerAction ? (
				<div className="flex items-center justify-between gap-2">
					<Label htmlFor={id} className={labelClassName}>
						Account Notes
					</Label>
					{headerAction}
				</div>
			) : (
				<Label htmlFor={id} className={labelClassName}>
					Account Notes
				</Label>
			)}
			<textarea
				id={id}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				disabled={disabled}
				rows={rows}
				placeholder={placeholder}
				className="w-full resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
			/>
		</div>
	);
}
