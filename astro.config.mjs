// @ts-check
import { defineConfig } from 'astro/config';

// Served at the hub's address through a service binding (DECISIONS #20, hub #20): the hub hands
// /dashboards/ecommerce-ops-dashboard/live/* to this Worker with the prefix stripped, so the files stay at the root
// of dist/ while every link carries the prefix. BASE_PATH=/ builds for a standalone address instead.
export default defineConfig({
  site: process.env.SITE_URL || 'https://example.com',
  base: process.env.BASE_PATH || '/dashboards/ecommerce-ops-dashboard/live/',
  output: 'static',
  trailingSlash: 'ignore',
  build: { format: 'directory' },
});
