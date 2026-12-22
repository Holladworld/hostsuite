/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { unoptimized: true },
  async rewrites() {
    return [
      { source: '/help', destination: '/knowledge' },
      { source: '/help/:slug', destination: '/knowledge/:slug' },
    ];
  },
};

module.exports = nextConfig;
