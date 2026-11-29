import type { NextConfig } from "next";

// The browser only talks to Next; /api/v1/* is proxied to the Express API (no CORS, API URL stays server-side).
const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${process.env.API_URL ?? "http://localhost:4000"}/api/v1/:path*` }];
  },
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
};
export default nextConfig;
