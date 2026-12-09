import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";
import * as authSchema from "../auth-schema";

/**
 * Use Supabase's transaction-mode pooler (POSTGRES_URL, port 6543). The session-mode
 * connection (POSTGRES_URL_NON_POOLING, port 5432) allows only 15 clients in total: with
 * several serverless instances each holding connections open, it fills up and every request
 * fails with "max clients reached in session mode". Transaction mode lends a connection only
 * for each query or transaction, which is what serverless needs (it requires prepare: false,
 * set below).
 */
const connectionString = process.env.POSTGRES_URL ?? process.env.POSTGRES_URL_NON_POOLING;

if (!connectionString) {
  throw new Error(
    "POSTGRES_URL is not set. Update your environment variables with the Postgres connection string.",
  );
}

declare global {
  var __drizzleClient: ReturnType<typeof postgres> | undefined;
}

const client =
  globalThis.__drizzleClient ??
  postgres(connectionString, {
    ssl: "require",
    max: 5,
    prepare: false,
    // Close connections a serverless instance isn't using, rather than holding them while idle
    idle_timeout: 20,
    max_lifetime: 60 * 30,
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__drizzleClient = client;
}

export const db = drizzle(client, { schema: { ...schema, ...authSchema } });


