// Added by ejs2react (ADR-045). The Express app (the API and form posts) runs
// next to this Next.js app; src/proxy.ts sends those requests to it.

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The converted pages were proven against the old templates as written
  reactStrictMode: true,
};

export default nextConfig;
