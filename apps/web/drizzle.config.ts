import { join } from "node:path";
import { defineConfig } from "drizzle-kit";

export default defineConfig({
	schema: "./src/db/schema.ts",
	out: "./drizzle",
	dialect: "sqlite",
	dbCredentials: {
		url:
			process.env.DATABASE_URL ??
			join(process.env.OPENBUDGET_DATA_DIR ?? "data", "sqlite.db"),
	},
});
