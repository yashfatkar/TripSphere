import type { NextConfig } from 'next';

const dev = process.env.NODE_ENV === 'development';
const config: NextConfig = {
  reactStrictMode: true,
  // The build makes plain files, which the API server hands out. One address, no CORS.
  ...(dev
    ? { rewrites: async () => [{ source: '/api/:path*', destination: 'http://localhost:4000/api/:path*' }] }
    : { output: 'export' as const }),
};
export default config;
