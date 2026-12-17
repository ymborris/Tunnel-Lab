import type { NextConfig } from 'next';

const staticExport = process.env.NEXT_PUBLIC_TUNNELLAB_STATIC === '1';
const basePath = process.env.NEXT_PUBLIC_TUNNELLAB_BASE_PATH || '';
const config: NextConfig = {
  basePath,
  ...(staticExport ? { output: 'export', trailingSlash: true } : {}),
  devIndicators: false,
  poweredByHeader: false,
  allowedDevOrigins: ['*.e2b.app'],
  experimental: { cpus: 1 },
};
export default config;
