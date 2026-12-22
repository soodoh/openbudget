import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import type { Rolldown } from "vite";
import { defineConfig, loadEnv } from "vite";
import { prepareDevEnvironment } from "./scripts/dev-secrets.ts";

const suppressVendorUseClientWarning: Rolldown.WarningHandlerWithDefault = (
	warning,
	defaultHandler,
) => {
	const isVendor =
		warning.id?.includes("node_modules") ||
		warning.message.includes("node_modules");
	if (
		warning.code === "MODULE_LEVEL_DIRECTIVE" &&
		isVendor &&
		warning.message.includes('"use client"')
	) {
		return;
	}
	defaultHandler(warning);
};

export default defineConfig(({ command, mode }) => {
	const env = loadEnv(mode, process.cwd(), "");
	for (const key of Object.keys(env)) {
		process.env[key] ??= env[key];
	}
	if (command === "serve") {
		prepareDevEnvironment(process.env, import.meta.dirname);
	}
	return {
		resolve: { tsconfigPaths: true },
		build: {
			rolldownOptions: {
				onwarn: suppressVendorUseClientWarning,
			},
		},
		server: {
			port: 3000,
			watch: { ignored: ["**/data/**"] },
		},
		plugins: [
			tailwindcss(),
			tanstackStart(),
			nitro({
				preset: "bun",
				plugins: [
					"./src/server/scheduled-transaction-tick.ts",
					"./src/server/bank-sync-scheduler.ts",
					"./src/server/market-price-scheduler.ts",
					"./src/server/sync-tombstone-pruning.ts",
					"./src/server/attachment-orphan-sweep.ts",
				],
				rolldownConfig: {
					onwarn: suppressVendorUseClientWarning,
				},
			}),
			viteReact(),
		],
	};
});
