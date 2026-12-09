import { defineConfig } from "drizzle-kit";

// Regenerate migrations after editing the schema: npm run generate -w packages/db
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
});
