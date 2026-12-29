import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // web-push is Node-only (crypto, https); keep it out of the bundle and load it at run time
  serverExternalPackages: ['web-push'],
  images: {
    // player photos rarely change: keep resized copies for a month
    minimumCacheTTL: 2678400,
    formats: ['image/avif', 'image/webp'],
  },
};

export default nextConfig;
