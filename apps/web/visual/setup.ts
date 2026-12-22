import "@/styles/globals.css";
import { afterAll, afterEach, beforeEach } from "vitest";
import { page } from "vitest/browser";
import {
	VISUAL_DISABLE_MOTION_CSS,
	VISUAL_VIEWPORTS,
} from "../visual-browser-options.mjs";
import { failOnUnstubbedRequests } from "./fixtures";
import { parkPointer } from "./fixtures/pointer";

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
	if (document.activeElement instanceof HTMLElement) {
		document.activeElement.blur();
	}
	await parkPointer();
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
	failOnUnstubbedRequests("test");
});

// For a request made after the last test's afterEach.
afterAll(() => failOnUnstubbedRequests("test file's teardown"));
