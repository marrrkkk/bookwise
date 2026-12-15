const isProduction = process.env.NODE_ENV === 'production';

// No nonce middleware in Phase 0, so App Router inline flight scripts need
// 'unsafe-inline' on script-src; tighten to a nonce policy when middleware lands.
// 'unsafe-eval' and ws: are dev-only (React dev eval + HMR socket).
const scriptSrc = isProduction
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-eval' 'unsafe-inline'";
const connectSrc = isProduction
  ? "connect-src 'self'"
  : "connect-src 'self' ws: wss:";

const contentSecurityPolicy = [
  "default-src 'self'",
  scriptSrc,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  connectSrc,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
].join('; ');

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
  // Cap Turbopack memory in the 2-core codespace so dev is not SIGKILLed (04 6.2).
  turbopack: {
    memoryLimit: 2048,
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy,
          },
        ],
      },
    ];
  },
  webpack(config, { dev }) {
    if (dev) {
      config.cache = { type: 'filesystem', maxMemoryGenerations: 1 };
    }
    return config;
  },
};

module.exports = nextConfig;
