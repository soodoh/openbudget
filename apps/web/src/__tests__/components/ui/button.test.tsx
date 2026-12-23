import { afterEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { Button, buttonVariants } from "@/components/ui/button";

afterEach(() => {
	document.documentElement.classList.remove("dark");
});

describe("outline link buttons", () => {
	it.each(["light", "dark"])(
		"show the same border as an outline Button in the %s theme",
		async (theme) => {
			document.documentElement.classList.toggle("dark", theme === "dark");
			const screen = await render(
				<>
					<Button variant="outline">Button</Button>
					<a href="#report" className={buttonVariants({ variant: "outline" })}>
						Open report
					</a>
				</>,
			);
			const borderColor = (role: "button" | "link") =>
				getComputedStyle(screen.getByRole(role).element()).borderTopColor;

			expect(borderColor("link")).not.toBe("rgba(0, 0, 0, 0)");
			expect(borderColor("link")).toBe(borderColor("button"));
		},
	);
});
