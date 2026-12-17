import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

/**
 * Rate limiting with Upstash Redis (production) or in-memory fallback (local dev).
 * When UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set, uses Redis.
 * Otherwise falls back to in-memory store for local development.
 *
 * Who a limit applies to: a church's staff usually share one office internet connection, so
 * limits are counted per signed-in user, not per IP address (see getClientKey). Before sign-in
 * there is no user yet, so sign-in and reset requests are counted per email address instead
 * (see checkEmailRateLimit).
 */

export interface RateLimitConfig {
  type: string; // Keeps each limit's count separate
  maxRequests: number;
  windowMs: number; // Time window in milliseconds
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const RATE_LIMITS = {
  API: { type: "api", maxRequests: 100, windowMs: MINUTE },
  BULK: { type: "bulk", maxRequests: 10, windowMs: HOUR },
  SUPPORT: { type: "support", maxRequests: 10, windowMs: 15 * MINUTE },
  CONTACT: { type: "contact", maxRequests: 5, windowMs: 15 * MINUTE },
  SIGNUP: { type: "signup", maxRequests: 5, windowMs: HOUR },
  // Sign-in: per email address, with a higher limit for everyone at one IP address together,
  // which stops someone trying a password against many accounts
  AUTH: { type: "auth", maxRequests: 10, windowMs: 15 * MINUTE },
  AUTH_IP: { type: "auth-ip", maxRequests: 100, windowMs: 15 * MINUTE },
  // Entering a 2FA code while signing in: per IP address, as the request doesn't say who it's for
  TWO_FACTOR: { type: "two-factor", maxRequests: 20, windowMs: 15 * MINUTE },
  PASSWORD_RESET: { type: "password-reset", maxRequests: 3, windowMs: HOUR },
  PASSWORD_RESET_IP: { type: "password-reset-ip", maxRequests: 20, windowMs: HOUR },
} as const satisfies Record<string, RateLimitConfig>;

// In-memory store for fallback when Upstash is not configured
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

// Clean up expired entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (entry.resetAt < now) {
      rateLimitStore.delete(key);
    }
  }
}, 5 * MINUTE);

// Upstash limiters, created the first time each is used
const upstashLimiters = new Map<string, Ratelimit>();

// Logged once per server instance, so a missing variable is visible without flooding the logs
let warnedMissingUpstash = false;

function getUpstashLimiter(config: RateLimitConfig): Ratelimit | null {
  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    // Live site only: preview deployments may not have the Upstash variables
    if (process.env.VERCEL_ENV === "production" && !warnedMissingUpstash) {
      warnedMissingUpstash = true;
      console.error(
        "[Rate Limit] UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN is not set. " +
          "Falling back to per-server memory, which barely limits anything on Vercel."
      );
    }
    return null;
  }

  let limiter = upstashLimiters.get(config.type);
  if (!limiter) {
    limiter = new Ratelimit({
      redis: Redis.fromEnv(),
      limiter: Ratelimit.fixedWindow(config.maxRequests, `${config.windowMs} ms`),
      prefix: `@upstash/ratelimit:${config.type}`,
      analytics: false,
      timeout: 3000,
    });
    upstashLimiters.set(config.type, limiter);
  }
  return limiter;
}

/** Short hash, so session tokens and email addresses are never stored in Redis */
async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

function getIp(request: Request | NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

/**
 * The session token from better-auth's cookie, or null if there isn't one or its signature is
 * wrong. Without the signature check, anyone could avoid the limits by making up a new cookie for
 * each request. The cookie's format is "<token>.<base64 HMAC-SHA256 of the token>".
 */
async function getSignedSessionToken(request: Request | NextRequest): Promise<string | null> {
  const cookie = getSessionCookie(request);
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!cookie || !secret) return null;

  try {
    const value = decodeURIComponent(cookie);
    const dot = value.lastIndexOf(".");
    if (dot < 1) return null;

    const token = value.slice(0, dot);
    const signature = Uint8Array.from(atob(value.slice(dot + 1)), (c) => c.charCodeAt(0));
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const valid = await crypto.subtle.verify("HMAC", key, signature, encoder.encode(token));
    return valid ? token : null;
  } catch {
    return null;
  }
}

/**
 * Who a request counts against: the signed-in user's session, or the IP address if not signed in.
 * Uses the session rather than the user's id, which would need a database query on every request.
 */
async function getClientKey(request: Request | NextRequest): Promise<string> {
  const token = await getSignedSessionToken(request);
  return token ? `session:${await hash(token)}` : `ip:${getIp(request)}`;
}

function tooManyRequests(limit: number, reset: number): NextResponse {
  const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000));
  return NextResponse.json(
    { error: "Too many requests", retryAfter },
    {
      status: 429,
      headers: {
        "Retry-After": retryAfter.toString(),
        "X-RateLimit-Limit": limit.toString(),
        "X-RateLimit-Remaining": "0",
        "X-RateLimit-Reset": new Date(reset).toISOString(),
      },
    }
  );
}

async function checkKey(key: string, config: RateLimitConfig): Promise<NextResponse | null> {
  const limiter = getUpstashLimiter(config);

  if (limiter) {
    try {
      const { success, limit, reset } = await limiter.limit(key);
      return success ? null : tooManyRequests(limit, reset);
    } catch (error) {
      console.error("[Rate Limit] Upstash error, failing open:", error);
      return null; // Fail open to avoid blocking users
    }
  }

  const storeKey = `${config.type}:${key}`;
  const now = Date.now();
  const entry = rateLimitStore.get(storeKey);
  if (!entry || entry.resetAt < now) {
    rateLimitStore.set(storeKey, { count: 1, resetAt: now + config.windowMs });
    return null;
  }
  if (entry.count >= config.maxRequests) {
    return tooManyRequests(config.maxRequests, entry.resetAt);
  }
  entry.count++;
  return null;
}

/**
 * Check a limit for the signed-in user, or for the IP address if not signed in.
 * Returns null if within the limit, or the error response to send if it's exceeded.
 */
export async function checkRateLimit(
  request: Request | NextRequest,
  config: RateLimitConfig
): Promise<NextResponse | null> {
  return checkKey(await getClientKey(request), config);
}

/** Check a limit for everyone at the request's IP address together, signed in or not */
export async function checkIpRateLimit(
  request: Request | NextRequest,
  config: RateLimitConfig
): Promise<NextResponse | null> {
  return checkKey(`ip:${getIp(request)}`, config);
}

/**
 * Check the limits for a sign-in or reset request: one for the email address in the request, and
 * a higher one for the IP address. The email limit also includes the IP address, so someone
 * elsewhere can't lock a user out by using up their attempts.
 */
export async function checkEmailRateLimit(
  request: Request | NextRequest,
  emailConfig: RateLimitConfig,
  ipConfig: RateLimitConfig
): Promise<NextResponse | null> {
  const ipResponse = await checkIpRateLimit(request, ipConfig);
  if (ipResponse) return ipResponse;

  let email = "";
  try {
    const body = await request.clone().json();
    if (typeof body?.email === "string") email = body.email.trim().toLowerCase();
  } catch {
    // Not JSON: requests without an email share one count per IP address
  }
  return checkKey(`ip:${getIp(request)}:email:${email ? await hash(email) : "none"}`, emailConfig);
}
