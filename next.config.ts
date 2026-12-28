import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The idle "N" badge covers the bottom-left live-update toasts. Errors and diagnostics still show.
  devIndicators: false,
  // Lets a second dev server or a test build run next to `next dev` without sharing .next/.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

export default nextConfig;
