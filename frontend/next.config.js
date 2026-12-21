const path = require('path');

/** @type {import('next').NextConfig} */

const parseOrigin = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
};

const parseRemotePattern = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    const protocol = parsed.protocol.replace(':', '');
    if (protocol !== 'http' && protocol !== 'https') return null;
    return {
      protocol,
      hostname: parsed.hostname,
      ...(parsed.port ? { port: parsed.port } : {}),
      pathname: '/uploads/**',
    };
  } catch {
    return null;
  }
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
const socketUrl = process.env.NEXT_PUBLIC_SOCKET_URL || apiUrl;
const apiOrigin = parseOrigin(apiUrl) || 'http://localhost:3001';
const socketOrigin = parseOrigin(socketUrl) || apiOrigin;

const connectSources = Array.from(
  new Set(["'self'", 'ws:', 'wss:', apiOrigin, socketOrigin]),
);
const imgSources = Array.from(
  new Set(["'self'", 'data:', 'blob:', 'https://ui-avatars.com', 'https://res.cloudinary.com', apiOrigin]),
);
const isHttpsDeployment =
  apiOrigin.startsWith('https://') || socketOrigin.startsWith('https://');

const cspDirectives = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src ${imgSources.join(' ')}`,
  "font-src 'self'",
  `connect-src ${connectSources.join(' ')}`,
  "frame-src https://www.youtube.com https://player.vimeo.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isHttpsDeployment ? ['upgrade-insecure-requests'] : []),
];

// Security headers applied to every Next.js page response.
// Keep in sync with backend Helmet CSP in backend/src/main.ts.
const securityHeaders = [
  {
    key: 'X-DNS-Prefetch-Control',
    value: 'on',
  },
  {
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
  {
    // Content-Security-Policy for the Next.js frontend.
    //
    // script-src:
    //   'self'            — Next.js JS bundles served from /_next/static
    //   'unsafe-inline'   — Next.js requires this for its inline bootstrap script
    //                       (__NEXT_DATA__ hydration). Remove once nonce-based CSP
    //                       is implemented via a custom Next.js Document.
    //
    // style-src:
    //   'unsafe-inline'   — Tailwind CSS and react-hot-toast inject inline styles.
    //
    // img-src:
    //   ui-avatars.com    — avatar fallback images
    //   res.cloudinary.com — uploaded auction images
    //   apiOrigin         — configured backend /uploads fallback
    //
    // connect-src:
    //   ws: wss:          — Socket.IO WebSocket transport
    //   apiOrigin / socketOrigin — configured backend API & WebSocket origins
    //
    // frame-src:
    //   youtube.com / vimeo.com — embedded product videos on auction detail pages
    key: 'Content-Security-Policy',
    value: cspDirectives.join('; '),
  },
];

const apiRemotePattern = parseRemotePattern(apiUrl);

const nextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname),
  reactStrictMode: true,

  webpack(config, { isServer }) {
    // Prevent webpack from walking above frontend/ to stray parent node_modules directories
    config.resolve.modules = [path.resolve(__dirname, 'node_modules')];
    if (!isServer) {
      config.resolve.alias = {
        ...(config.resolve.alias || {}),
        process: require.resolve('next/dist/build/polyfills/process'),
      };
    }
    return config;
  },

  async headers() {
    return [
      {
        // Apply security headers to all routes
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },

  images: {
    remotePatterns: [
      ...(apiRemotePattern ? [apiRemotePattern] : []),
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '3001',
        pathname: '/uploads/**',
      },
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
};

module.exports = nextConfig;
