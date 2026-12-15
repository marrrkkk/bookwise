/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Dev must never mutate repo files (Next auto-appended to AGENTS.md).
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  images: {
    formats: ['image/avif', 'image/webp'],
  },
  // Next 16 requires a turbopack config present alongside any webpack config.
  turbopack: {},
  // CSP is owned by proxy.ts (per-request nonce policy in lib/auth/csp.ts)
  // since Phase 1. No headers() block here — a static CSP would conflict with
  // the nonce policy the proxy sets on every matched response.
  webpack(config, { dev }) {
    if (dev) {
      config.cache = { type: 'filesystem', maxMemoryGenerations: 1 };
    }
    return config;
  },
};

module.exports = nextConfig;
