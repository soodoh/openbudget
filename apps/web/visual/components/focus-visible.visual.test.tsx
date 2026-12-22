import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { captureVisual } from "../capture";
import { renderVisual, settleVisualFrame, type VisualTheme } from "../helpers";

/** A focus starting point, so the next `Tab` lands on the control after it. */
function TabStart({ name }: { name: string }) {
	return <span tabIndex={-1} data-testid={`before-${name}`} />;
}

function ControlBoard() {
	return (
		<div className="w-[440px] space-y-4 text-sm">
			<div className="flex gap-3">
				<div>
					<TabStart name="primary" />
					<Button>Save</Button>
				</div>
				<div>
					<TabStart name="outline" />
					<Button variant="outline">Cancel</Button>
				</div>
				<div>
					<TabStart name="destructive" />
					<Button variant="destructive">Delete</Button>
				</div>
			</div>
			<div>
				<TabStart name="input" />
				<Input aria-label="Payee" defaultValue="Blue Bottle" />
			</div>
			<div>
				<TabStart name="tabs" />
				<Tabs defaultValue="all">
					<TabsList>
						<TabsTrigger value="all">All</TabsTrigger>
						<TabsTrigger value="unreviewed">Unreviewed</TabsTrigger>
					</TabsList>
				</Tabs>
			</div>
			<div>
				<TabStart name="checkbox" />
				<label className="inline-flex items-center gap-2">
					<input type="checkbox" className="size-4 accent-primary" />
					Cleared
				</label>
			</div>
		</div>
	);
}

const TARGETS = {
	primary: () => page.getByRole("button", { name: "Save" }),
	outline: () => page.getByRole("button", { name: "Cancel" }),
	destructive: () => page.getByRole("button", { name: "Delete" }),
	input: () => page.getByRole("textbox", { name: "Payee" }),
	tabs: () => page.getByRole("tab", { name: "All" }),
	checkbox: () => page.getByRole("checkbox", { name: "Cleared" }),
};

function renderBoard(theme: VisualTheme) {
	return renderVisual(<ControlBoard />, {
		theme,
		viewport: { width: 520, height: 320 },
	});
}

async function captureKeyboardFocus(
	theme: VisualTheme,
	name: keyof typeof TARGETS,
) {
	const { root } = await renderBoard(theme);

	(page.getByTestId(`before-${name}`).element() as HTMLElement).focus();
	await userEvent.tab();

	const target = TARGETS[name]();
	await expect.element(target).toHaveFocus();
	expect(target.element().matches(":focus-visible")).toBe(true);
	await settleVisualFrame();
	await captureVisual(root, `focus-${name}-${theme}`, { keepFocus: true });
}

describe("keyboard focus rings", () => {
	// These two run first and in this order: the Light capture right after the
	// Dark one proves the runner leaks no theme class, hover, or focus.
	it("renders the destructive button ring in dark theme", async () => {
		await captureKeyboardFocus("dark", "destructive");
	});

	it("renders resting buttons and inputs in light theme", async () => {
		const { root } = await renderBoard("light");

		expect(document.documentElement.classList.contains("dark")).toBe(false);
		expect(document.activeElement).toBe(document.body);
		expect(root.element().querySelectorAll(":hover, :focus")).toHaveLength(0);
		await captureVisual(root, "controls-light");
	});

	it.each([
		["light", "primary"],
		["light", "outline"],
		["light", "destructive"],
		["light", "input"],
		["light", "tabs"],
		["light", "checkbox"],
		["dark", "primary"],
		["dark", "outline"],
		["dark", "input"],
		["dark", "tabs"],
		["dark", "checkbox"],
	] as const)("renders the %s %s ring", async (theme, name) => {
		await captureKeyboardFocus(theme, name);
	});
});
