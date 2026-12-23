import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The idle "N" badge covers the bottom-left live-update toasts. Errors and diagnostics still show.
  devIndicators: false,
};

export default nextConfig;
