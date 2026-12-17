// Sentry for the edge runtime, which runs middleware.ts
import * as Sentry from "@sentry/nextjs";
import {
  DATA_COLLECTION,
  SENTRY_DSN,
  SENTRY_ENVIRONMENT,
  TRACES_SAMPLE_RATE,
} from "@/lib/sentry-options";

Sentry.init({
  dsn: SENTRY_DSN,
  environment: SENTRY_ENVIRONMENT,
  tracesSampleRate: TRACES_SAMPLE_RATE,
  dataCollection: DATA_COLLECTION,
  enableLogs: true,

  integrations: [
    // Includes the rate limiter's "[Rate Limit]" warnings, which come from middleware
    Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] }),
  ],
});
