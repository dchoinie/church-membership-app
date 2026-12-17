/**
 * Sentry settings shared by the browser, server and edge setups (instrumentation-client.ts,
 * sentry.server.config.ts, sentry.edge.config.ts).
 *
 * The app holds member records, tax IDs, birth dates and giving, so Sentry gets error and
 * timing data only: no request or response bodies, database values, local variables, cookies
 * or user details.
 */
export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

// "production" on the live site, "preview" on Vercel preview deployments, "development" locally.
// NEXT_PUBLIC_VERCEL_ENV is the copy of VERCEL_ENV that Vercel exposes to the browser.
export const SENTRY_ENVIRONMENT =
  process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.VERCEL_ENV || process.env.NODE_ENV;

// Every request locally, so traces show up while testing; 10% in production to stay in quota
export const TRACES_SAMPLE_RATE = process.env.NODE_ENV === "development" ? 1.0 : 0.1;

export const DATA_COLLECTION = {
  userInfo: false, // no email, username or IP address
  cookies: false,
  httpBodies: [], // bodies carry member and giving records
  databaseQueryData: false, // query values are member data
  stackFrameVariables: false, // local variables can hold member records
};
