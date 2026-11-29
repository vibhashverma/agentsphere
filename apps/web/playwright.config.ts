import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "e2e", timeout: 60000, workers: 1, use: { baseURL: process.env.WEB_URL ?? "http://localhost:3000", viewport: { width: 1280, height: 800 } } });
