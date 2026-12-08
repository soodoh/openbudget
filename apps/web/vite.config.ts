import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import type { Rolldown } from "vite";
import { defineConfig, loadEnv } from "vite";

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

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), "");
	for (const key of Object.keys(env)) {
		process.env[key] ??= env[key];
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
				],
				rolldownConfig: {
					onwarn: suppressVendorUseClientWarning,
				},
			}),
			viteReact(),
		],
	};
});
