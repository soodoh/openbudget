/**
 * The only place component visual specs call `toMatchScreenshot`
 * (`architecture.test.ts` enforces it). A hover or clipped content repeats
 * exactly, so a baseline holding either one still passes.
 */
import { expect } from "vitest";
import type { Locator } from "vitest/browser";
import { VISUAL_VIEWPORTS } from "../visual-browser-options.mjs";
import { parkPointer } from "./fixtures/pointer";
import {
	settleVisualFrame,
	setVisualViewport,
	type VisualViewportPreset,
} from "./helpers";

export interface CaptureOptions {
	/**
	 * The capture is meant to be cut off, like a dialog in a short viewport or
	 * a scrolled sheet.
	 */
	readonly clipped?: boolean;
	/** The capture is of a focus state. */
	readonly keepFocus?: boolean;
}

/** An element screenshot silently loses whatever lies outside these bounds. */
function assertFits(element: Element, name: string): void {
	const { width, height } = element.getBoundingClientRect();
	if (width > window.innerWidth || height > window.innerHeight) {
		throw new Error(
			`${name}: the ${width}x${height} element does not fit the viewport (${window.innerWidth}x${window.innerHeight}). Grow the viewport, or pass { clipped: true } if the cut is intended.`,
		);
	}
	if (
		element.scrollWidth > element.clientWidth ||
		element.scrollHeight > element.clientHeight
	) {
		throw new Error(
			`${name}: the element cuts off its content (${element.scrollWidth}x${element.scrollHeight} in ${element.clientWidth}x${element.clientHeight}). Pass { clipped: true } if the cut is intended.`,
		);
	}
}

/**
 * Compares `target` with its baseline at rest: the pointer parked in a corner,
 * nothing focused, and the frame settled. Fails when the capture would cut the
 * element off.
 */
export async function captureVisual(
	target: Locator,
	name: string,
	{ clipped = false, keepFocus = false }: CaptureOptions = {},
): Promise<void> {
	await parkPointer();
	if (!keepFocus && document.activeElement instanceof HTMLElement) {
		document.activeElement.blur();
	}
	await settleVisualFrame();
	if (!clipped) assertFits(target.element(), name);
	await expect(target).toMatchScreenshot(name);
}

/**
 * Screenshots the whole element at the preset's width. The viewport grows to
 * the content's height first, as anything below it would be cut off.
 */
export async function captureWholeElement(
	target: Locator,
	viewport: VisualViewportPreset,
	name: string,
	options?: CaptureOptions,
): Promise<void> {
	const { width, height } = VISUAL_VIEWPORTS[viewport];
	const element = target.element();
	await setVisualViewport({
		width,
		// The box can end in a fraction of a pixel that `scrollHeight` rounds off.
		height: Math.max(
			height,
			element.scrollHeight,
			Math.ceil(element.getBoundingClientRect().height),
		),
	});
	await captureVisual(target, name, options);
}
