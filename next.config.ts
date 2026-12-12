import type { NextConfig } from "next";

// Demo project: no caching. Every page and route renders fresh per request.
const nextConfig: NextConfig = {
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Locally the FastAPI service runs under uvicorn; on Vercel, vercel.json routes /api/py/* to it.
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];
    const target = process.env.PY_SERVICE_URL ?? "http://127.0.0.1:8787";
    return [{ source: "/api/py/:path*", destination: `${target}/api/py/:path*` }];
  },
};

export default nextConfig;
