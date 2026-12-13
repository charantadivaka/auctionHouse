/** @type {import('next').NextConfig} */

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
    //   localhost:3001    — local dev upload fallback
    //
    // connect-src:
    //   ws: wss:          — Socket.IO WebSocket transport
    //   The backend origin is intentionally left as 'self' equivalent via ws/wss.
    //   Axios REST calls go to the same origin in production or via CORS in dev.
    //
    // frame-src:
    //   youtube.com / vimeo.com — embedded product videos on auction detail pages
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://ui-avatars.com https://res.cloudinary.com http://localhost:3001",
      "font-src 'self'",
      "connect-src 'self' ws: wss: http://localhost:3001 https://localhost:3001",
      "frame-src https://www.youtube.com https://player.vimeo.com",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "upgrade-insecure-requests",
    ].join('; '),
  },
];

const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,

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
