import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { captureVisual } from "./capture";
import { renderVisual } from "./helpers";

const viewport = { width: 320, height: 240 };

describe("captureVisual", () => {
	it.each([
		{ name: "taller than the viewport", className: "h-[300px] w-20" },
		{ name: "wider than the viewport", className: "h-20 w-[400px]" },
	])("refuses an element $name", async ({ className }) => {
		await renderVisual(<div data-testid="box" className={className} />, {
			viewport,
		});

		await expect(
			captureVisual(page.getByTestId("box"), "refused"),
		).rejects.toThrow("does not fit the viewport");
	});

	it("refuses content scrolled out of the element", async () => {
		await renderVisual(
			<div data-testid="panel" className="h-20 overflow-y-auto">
				<div className="h-40" />
			</div>,
			{ viewport },
		);

		await expect(
			captureVisual(page.getByTestId("panel"), "refused"),
		).rejects.toThrow("cuts off its content");
	});

	it("captures a cut-off element that opts out, with no hover or focus", async () => {
		await renderVisual(
			<div data-testid="panel" className="h-20 overflow-y-auto">
				<button type="button" className="p-2 hover:bg-primary">
					Dismiss
				</button>
				<div className="h-40" />
			</div>,
			{ viewport },
		);
		const button = page.getByRole("button", { name: "Dismiss" });
		await button.click();

		await captureVisual(page.getByTestId("panel"), "clipped-at-rest", {
			clipped: true,
		});

		expect(button.element().matches(":hover, :focus")).toBe(false);
	});
});
