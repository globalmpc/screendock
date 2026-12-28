/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  // No page uses next/image. Turning the optimizer off makes /_next/image a
  // plain 404, so its known security holes cannot be reached
  images: { unoptimized: true },
  async headers() {
    return [
      {
        // Every page: never framed by another site (clickjacking), no type
        // guessing, and other sites see only our origin, never a share path
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // The URL carries a one-time code until the page strips it
        source: "/desktop/open",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
