/**
 * Shared deterministic Chromium launch, context, viewport, and screenshot
 * options consumed by both `vitest.visual.config.ts` and
 * `playwright.visual.config.ts`.
 */

export const VISUAL_LOCALE = "en-US";
export const VISUAL_TIMEZONE_ID = "UTC";
export const VISUAL_DEVICE_SCALE_FACTOR = 1;

export const VISUAL_VIEWPORTS = Object.freeze({
	desktop: Object.freeze({ width: 1280, height: 800 }),
	phone: Object.freeze({ width: 390, height: 844 }),
});

/**
 * Deterministic Chromium flags for repeatable software rasterization inside the
 * pinned Linux/amd64 container image.
 */
export const VISUAL_CHROMIUM_ARGS = Object.freeze([
	"--disable-partial-raster",
	"--disable-gpu",
	"--disable-skia-runtime-opts",
	"--disable-lcd-text",
	"--font-render-hinting=none",
	"--force-color-profile=srgb",
	"--hide-scrollbars",
]);

export const VISUAL_CONTEXT_OPTIONS = Object.freeze({
	deviceScaleFactor: VISUAL_DEVICE_SCALE_FACTOR,
	locale: VISUAL_LOCALE,
	timezoneId: VISUAL_TIMEZONE_ID,
	reducedMotion: "reduce",
	colorScheme: "light",
});

export const VISUAL_SCREENSHOT_OPTIONS = Object.freeze({
	animations: "disabled",
	caret: "hide",
});

/**
 * Stylesheet injected during visual captures to eliminate CSS transitions,
 * animations, smooth scrolling, and blinking text carets.
 */
export const VISUAL_DISABLE_MOTION_CSS = `
*,
*::before,
*::after {
	animation-duration: 0s !important;
	animation-delay: 0s !important;
	animation-iteration-count: 1 !important;
	transition-duration: 0s !important;
	transition-delay: 0s !important;
	scroll-behavior: auto !important;
	caret-color: transparent !important;
}
`;
