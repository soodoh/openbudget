/**
 * THROWAWAY PROTOTYPE COMPONENT — do not merge to main.
 * Floating bottom-center switcher for cycling UI prototype variants via `?variant=`.
 */
import { ChevronLeft, ChevronRight, FlaskConical } from "lucide-react";
import { useEffect } from "react";
import { cn } from "@/lib/utils";

export interface PrototypeVariantOption<T extends string = string> {
	key: T;
	name: string;
}

interface PrototypeSwitcherProps<T extends string> {
	variants: readonly PrototypeVariantOption<T>[];
	current: T;
	onSelect: (variant: T) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return (
		tag === "INPUT" ||
		tag === "TEXTAREA" ||
		tag === "SELECT" ||
		target.isContentEditable
	);
}

export function PrototypeSwitcher<T extends string>({
	variants,
	current,
	onSelect,
}: PrototypeSwitcherProps<T>) {
	const currentIndex = Math.max(
		0,
		variants.findIndex((item) => item.key === current),
	);
	const active = variants[currentIndex] ?? variants[0];

	function cycle(delta: number) {
		const nextIndex = (currentIndex + delta + variants.length) % variants.length;
		const next = variants[nextIndex];
		if (next) onSelect(next.key);
	}

	useEffect(() => {
		function handleKeyDown(event: KeyboardEvent) {
			if (isEditableElement(event.target)) return;
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			if (event.key === "ArrowLeft") {
				event.preventDefault();
				const nextIndex =
					(currentIndex - 1 + variants.length) % variants.length;
				const next = variants[nextIndex];
				if (next) onSelect(next.key);
			} else if (event.key === "ArrowRight") {
				event.preventDefault();
				const nextIndex = (currentIndex + 1) % variants.length;
				const next = variants[nextIndex];
				if (next) onSelect(next.key);
			}
		}

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [currentIndex, onSelect, variants]);

	if (import.meta.env.PROD) return null;

	return (
		<div
			role="region"
			aria-label="Prototype variant switcher"
			className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2"
		>
			<div className="flex items-center gap-1 rounded-full border border-zinc-700/80 bg-zinc-950/95 px-2 py-1.5 text-xs text-zinc-100 shadow-2xl backdrop-blur-md dark:border-zinc-300/30 dark:bg-zinc-900/95">
				<span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
					<FlaskConical className="size-3" />
					Proto
				</span>
				<button
					type="button"
					onClick={() => cycle(-1)}
					aria-label="Previous variant"
					className="inline-flex size-6 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
				>
					<ChevronLeft className="size-4" />
				</button>
				<div className="flex items-center gap-1.5 px-1">
					<span className="font-semibold text-white">
						{active.key} ({active.name})
					</span>
					<span className="hidden text-[11px] text-zinc-400 sm:inline">
						· {currentIndex + 1}/{variants.length}
					</span>
				</div>
				<button
					type="button"
					onClick={() => cycle(1)}
					aria-label="Next variant"
					className="inline-flex size-6 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
				>
					<ChevronRight className="size-4" />
				</button>
				<div className="ml-1 hidden items-center gap-1 border-l border-zinc-700 pl-2 sm:flex">
					{variants.map((item) => (
						<button
							key={item.key}
							type="button"
							onClick={() => onSelect(item.key)}
							className={cn(
								"rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors",
								item.key === current
									? "bg-white text-zinc-950"
									: "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100",
							)}
						>
							{item.key}
						</button>
					))}
				</div>
			</div>
		</div>
	);
}
