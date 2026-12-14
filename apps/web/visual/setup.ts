import "@/styles/globals.css";
import { afterEach, beforeEach } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
	VISUAL_DISABLE_MOTION_CSS,
	VISUAL_VIEWPORTS,
} from "../visual-browser-options.mjs";

const VISUAL_STYLE_ID = "openbudget-visual-freeze";

function ensureVisualFreezeStyle(): void {
	if (document.getElementById(VISUAL_STYLE_ID)) {
		return;
	}
	const style = document.createElement("style");
	style.id = VISUAL_STYLE_ID;
	style.textContent = VISUAL_DISABLE_MOTION_CSS;
	document.head.append(style);
}

async function resetVisualState(): Promise<void> {
	ensureVisualFreezeStyle();
	document.documentElement.classList.remove("dark", "light");
	document.documentElement.style.colorScheme = "";
	if (document.activeElement instanceof HTMLElement) {
		document.activeElement.blur();
	}
	await userEvent.unhover(document.body);
	await page.viewport(
		VISUAL_VIEWPORTS.desktop.width,
		VISUAL_VIEWPORTS.desktop.height,
	);
}

beforeEach(async () => {
	await resetVisualState();
});

afterEach(async () => {
	await resetVisualState();
});
