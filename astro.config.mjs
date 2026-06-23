import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  site: "https://ryehowardstone.com",
  integrations: [sitemap()],
});

