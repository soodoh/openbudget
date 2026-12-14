import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DifferentiateWithoutColorProvider } from "@/lib/differentiate-without-color";
import { HideAmountsProvider } from "@/lib/hide-amounts";
import { ThemeProvider } from "@/lib/theme";
import { VISUAL_VIEWPORTS } from "../visual-browser-options.mjs";

export type VisualTheme = "light" | "dark";
export type VisualViewportPreset = keyof typeof VISUAL_VIEWPORTS;
export type VisualViewport =
	VisualViewportPreset | { readonly width: number; readonly height: number };

export interface RenderVisualOptions {
	readonly theme?: VisualTheme;
	readonly viewport?: VisualViewport;
	readonly hideAmounts?: boolean;
	readonly differentiateWithoutColor?: boolean;
	readonly wrapperClassName?: string;
}

/** Applies the requested theme class and color-scheme to the root document element. */
export function setVisualTheme(theme: VisualTheme): void {
	const root = document.documentElement;
	root.classList.remove("dark", "light");
	root.classList.add(theme);
	root.style.colorScheme = theme;
}

/** Resizes the Vitest browser viewport to a named preset or explicit pixel dimensions. */
export async function setVisualViewport(
	viewport: VisualViewport,
): Promise<void> {
	const dimensions =
		typeof viewport === "string" ? VISUAL_VIEWPORTS[viewport] : viewport;
	await page.viewport(dimensions.width, dimensions.height);
}

/** Waits for bundled fonts, decoded images, and two animation frames to settle. */
export async function settleVisualFrame(): Promise<void> {
	await document.fonts.ready;
	const images = Array.from(document.querySelectorAll("img"));
	await Promise.all(images.map((image) => image.decode().catch(() => {})));
	await new Promise<void>((resolve) => {
		requestAnimationFrame(() => {
			requestAnimationFrame(() => resolve());
		});
	});
}

/**
 * Renders a component with OpenBudget's display providers, theme tokens,
 * deterministic viewport, and settled font/frame state.
 */
export async function renderVisual(
	ui: React.ReactElement,
	options: RenderVisualOptions = {},
) {
	const {
		theme = "light",
		viewport = "desktop",
		hideAmounts = false,
		differentiateWithoutColor = false,
		wrapperClassName = "bg-background text-foreground p-6",
	} = options;

	await setVisualViewport(viewport);
	setVisualTheme(theme);

	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
			mutations: { retry: false },
		},
	});

	const screen = await render(
		<QueryClientProvider client={queryClient}>
			<ThemeProvider initialTheme={theme}>
				<TooltipProvider>
					<HideAmountsProvider hideAmounts={hideAmounts}>
						<DifferentiateWithoutColorProvider
							value={differentiateWithoutColor}
						>
							<div data-testid="visual-root" className={wrapperClassName}>
								{ui}
							</div>
						</DifferentiateWithoutColorProvider>
					</HideAmountsProvider>
				</TooltipProvider>
			</ThemeProvider>
		</QueryClientProvider>,
	);

	await settleVisualFrame();

	return {
		...screen,
		root: screen.getByTestId("visual-root"),
	};
}
