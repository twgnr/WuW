/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // Zwei Server im selben Ordner zerstören sich gegenseitig den Build-Ordner.
  // Für einen zweiten (z. B. Tests) NEXT_DIST_DIR=.next-test setzen.
  distDir: process.env.NEXT_DIST_DIR || '.next',
};

export default nextConfig;
