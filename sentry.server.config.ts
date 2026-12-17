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
    // The API routes report problems with console.warn/console.error (failed webhooks, email
    // sends, the rate limiter); send those to Sentry Logs too
    Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] }),
  ],
});
