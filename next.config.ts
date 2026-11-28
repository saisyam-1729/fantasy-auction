import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // web-push is Node-only (crypto, https); keep it out of the bundle and load it at run time
  serverExternalPackages: ['web-push'],
};

export default nextConfig;
