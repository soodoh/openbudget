import { defineConfig } from "@playwright/test";
import {
	VISUAL_CHROMIUM_ARGS,
	VISUAL_CONTEXT_OPTIONS,
	VISUAL_SCREENSHOT_OPTIONS,
	VISUAL_VIEWPORTS,
} from "./visual-browser-options.mjs";

const rawPort = process.env.OPENBUDGET_VISUAL_PORT ?? "3200";
const port = /^\d+$/.test(rawPort) ? Number(rawPort) : Number.NaN;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
	throw new Error(`Invalid OPENBUDGET_VISUAL_PORT: ${rawPort}`);
}
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
	testDir: "./e2e/visual",
	testMatch: "**/*.visual.spec.ts",
	outputDir: "./visual-results/app",
	snapshotPathTemplate:
		"{testDir}/{testFileDir}/__screenshots__/{testFileName}/{projectName}/{arg}{ext}",
	timeout: 60_000,
	expect: {
		timeout: 15_000,
		toHaveScreenshot: {
			maxDiffPixels: 0,
			threshold: 0,
			animations: VISUAL_SCREENSHOT_OPTIONS.animations,
			caret: VISUAL_SCREENSHOT_OPTIONS.caret,
		},
	},
	fullyParallel: false,
	forbidOnly: Boolean(process.env.GITHUB_ACTIONS),
	retries: 0,
	workers: 1,
	reporter: process.env.GITHUB_ACTIONS ? [["github"], ["list"]] : [["list"]],
	use: {
		baseURL,
		...VISUAL_CONTEXT_OPTIONS,
		launchOptions: {
			args: [...VISUAL_CHROMIUM_ARGS],
		},
		trace: "off",
		screenshot: "off",
		video: "off",
	},
	projects: [
		{
			name: "chromium-desktop-1280",
			use: {
				browserName: "chromium",
				viewport: { ...VISUAL_VIEWPORTS.desktop },
			},
		},
		{
			name: "chromium-phone-390",
			use: {
				browserName: "chromium",
				viewport: { ...VISUAL_VIEWPORTS.phone },
			},
		},
	],
	webServer: {
		command: "bun scripts/start-visual-server.ts",
		url: `${baseURL}/health/ready`,
		reuseExistingServer: false,
		timeout: 60_000,
		env: {
			OPENBUDGET_VISUAL_PORT: String(port),
		},
	},
});
