import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker 部署（infra/game）才輸出獨立伺服器；本機 npm run dev／build 不受影響
  ...(process.env.NEXT_OUTPUT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  // The local demo may be opened through either loopback hostname. Without
  // this, Next.js serves the HTML at 127.0.0.1 but blocks development assets,
  // leaving React controls visible yet non-interactive.
  allowedDevOrigins: ["127.0.0.1"],
  experimental: {
    agentUpgrade: "security",
  },
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
