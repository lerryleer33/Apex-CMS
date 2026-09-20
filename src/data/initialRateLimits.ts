import { ApiKeyRateLimit } from '../types';

export const INITIAL_RATE_LIMITS: ApiKeyRateLimit[] = [
  {
    id: 'key_prod_nextjs',
    name: 'Next.js Production Web (ISR & Edge)',
    keyPrefix: 'cms_live_e93a7d',
    fullKey: 'cms_live_e93a7d4b12c8491f9b33a2',
    environment: 'production',
    // Placeholder until the API answers: a key defaults to read-only.
    role: 'viewer',
    allowedCollections: ['*'],
    requestsPerMinute: 120,
    requestsPerHour: 3000,
    requestsPerDay: 50000,
    burstLimit: 25,
    strategy: 'sliding_window',
    actionOnBreach: 'reject_429',
    enabled: true,
    currentUsage: {
      minuteCount: 38,
      hourCount: 412,
      dayCount: 8940,
      lastRequestAt: new Date(Date.now() - 4000).toISOString(),
      resetMinuteAt: new Date(Date.now() + 28000).toISOString(),
      resetHourAt: new Date(Date.now() + 1400000).toISOString(),
      resetDayAt: new Date(Date.now() + 54000000).toISOString(),
      breachCount: 2
    },
    createdAt: new Date(Date.now() - 86400000 * 14).toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'key_mobile_app',
    name: 'iOS & Android Flutter App (Store v2.4)',
    keyPrefix: 'cms_live_880b3c',
    fullKey: 'cms_live_880b3cd6092147efa095de',
    environment: 'production',
    // Placeholder until the API answers: a key defaults to read-only.
    role: 'viewer',
    allowedCollections: ['articles', 'products', 'events-schedule', 'portfolio-projects'],
    requestsPerMinute: 60,
    requestsPerHour: 1500,
    requestsPerDay: 20000,
    burstLimit: 15,
    strategy: 'sliding_window',
    actionOnBreach: 'reject_429',
    enabled: true,
    currentUsage: {
      minuteCount: 14,
      hourCount: 180,
      dayCount: 3240,
      lastRequestAt: new Date(Date.now() - 12000).toISOString(),
      resetMinuteAt: new Date(Date.now() + 35000).toISOString(),
      resetHourAt: new Date(Date.now() + 2100000).toISOString(),
      resetDayAt: new Date(Date.now() + 61000000).toISOString(),
      breachCount: 0
    },
    createdAt: new Date(Date.now() - 86400000 * 7).toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'key_staging_ci',
    name: 'Staging CI/CD & Preview Deployments',
    keyPrefix: 'cms_test_4192b0',
    fullKey: 'cms_test_4192b0c39f114c81881b7e',
    environment: 'staging',
    // Placeholder until the API answers: a key defaults to read-only.
    role: 'viewer',
    allowedCollections: ['*'],
    requestsPerMinute: 30,
    requestsPerHour: 500,
    requestsPerDay: 5000,
    burstLimit: 8,
    strategy: 'fixed_window',
    actionOnBreach: 'reject_429',
    enabled: true,
    currentUsage: {
      minuteCount: 4,
      hourCount: 65,
      dayCount: 320,
      lastRequestAt: new Date(Date.now() - 45000).toISOString(),
      resetMinuteAt: new Date(Date.now() + 15000).toISOString(),
      resetHourAt: new Date(Date.now() + 2800000).toISOString(),
      resetDayAt: new Date(Date.now() + 72000000).toISOString(),
      breachCount: 0
    },
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'key_partner_feed',
    name: 'Partner Syndication News Feed (Strict Limit)',
    keyPrefix: 'cms_live_14f89a',
    fullKey: 'cms_live_14f89a71220a4b368ca5bb',
    environment: 'production',
    // Placeholder until the API answers: a key defaults to read-only.
    role: 'viewer',
    allowedCollections: ['articles'],
    requestsPerMinute: 15,
    requestsPerHour: 200,
    requestsPerDay: 1000,
    burstLimit: 4,
    strategy: 'token_bucket',
    actionOnBreach: 'reject_429',
    enabled: true,
    currentUsage: {
      minuteCount: 13,
      hourCount: 140,
      dayCount: 880,
      lastRequestAt: new Date(Date.now() - 2000).toISOString(),
      resetMinuteAt: new Date(Date.now() + 18000).toISOString(),
      resetHourAt: new Date(Date.now() + 900000).toISOString(),
      resetDayAt: new Date(Date.now() + 48000000).toISOString(),
      breachCount: 4
    },
    createdAt: new Date(Date.now() - 86400000 * 20).toISOString(),
    updatedAt: new Date().toISOString()
  }
];
