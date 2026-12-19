import { defineConfig } from "vite";

export default defineConfig({
  base: process.env.CAPACITOR_BUILD ? "/" : "/holy-saint-autobeat-studio/"
});
