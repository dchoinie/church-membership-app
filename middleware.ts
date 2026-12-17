import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { extractSubdomain, getChurchBySubdomain } from "@/lib/tenant-context";
import { isSetupComplete } from "@/lib/setup-helpers";
import {
  checkEmailRateLimit,
  checkIpRateLimit,
  checkRateLimit,
  RATE_LIMITS,
} from "@/lib/rate-limit";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// Public routes that don't require tenant context
const PUBLIC_ROUTES = [
  "/",
  "/forgot-password",
  "/reset-password",
  "/forgot-2fa",
  "/reset-2fa",
  "/verify-email",
  "/privacy",
  "/terms",
  "/about",
  "/api/auth",
  "/api/signup",
  "/api/invite",
  "/api/invite-signup",
  "/api/contact", // Contact form on marketing site
  "/api/stripe/webhook",
  "/api/user", // User API routes use better-auth, not Supabase
  "/continue", // Sends signed-in users to their church; checks the session itself
];

// Setup route - accessible before setup is complete
const SETUP_ROUTE = "/setup";

// Pages that must stay reachable without an active subscription. /setup-2fa comes before payment
// for new users, and /admin has its own super admin check.
const NO_SUBSCRIPTION_ROUTES = [SETUP_ROUTE, "/setup-2fa", "/add-church", "/support", "/admin"];

// Generated files for search engines and link previews (the image's name ends in a hash)
const PUBLIC_FILE_PATTERN = /^\/(robots\.txt|sitemap\.xml|opengraph-image[^/]*)$/;

/** True if the path is one of the routes or nested under it. "/" only matches itself. */
function matchesRoute(pathname: string, routes: string[]): boolean {
  return routes.some(
    (route) => pathname === route || (route !== "/" && pathname.startsWith(`${route}/`))
  );
}

/**
 * Apply the rate limit for an API route. Counted per signed-in user where there is one, and
 * otherwise per email or IP address (see lib/rate-limit.ts).
 */
function rateLimitApi(request: NextRequest, pathname: string): Promise<NextResponse | null> {
  const isWrite = request.method !== "GET";

  if (pathname.includes("/signup") && isWrite) {
    return checkIpRateLimit(request, RATE_LIMITS.SIGNUP);
  }

  // Password and 2FA resets. Checked before the general /auth rule below, as better-auth's
  // reset routes are under /api/auth too.
  if (pathname.includes("/request-password-reset") || pathname.includes("/2fa-reset/request")) {
    return checkEmailRateLimit(request, RATE_LIMITS.PASSWORD_RESET, RATE_LIMITS.PASSWORD_RESET_IP);
  }
  if (pathname.includes("/reset-password") || pathname.includes("/2fa-reset")) {
    return checkIpRateLimit(request, RATE_LIMITS.PASSWORD_RESET_IP);
  }

  if (isWrite) {
    // Signing in: there's no user yet, and a session cookie mustn't give extra attempts
    if (pathname.includes("/auth/sign-in") || pathname.includes("/invite-signup")) {
      return checkEmailRateLimit(request, RATE_LIMITS.AUTH, RATE_LIMITS.AUTH_IP);
    }
    if (pathname.includes("/two-factor/verify")) {
      return checkIpRateLimit(request, RATE_LIMITS.TWO_FACTOR);
    }
    if (pathname.includes("/auth/sign-up")) {
      return checkIpRateLimit(request, RATE_LIMITS.AUTH);
    }
    // Session checks happen often during normal use, so they get the general limit
    if ((pathname.includes("/auth") && !pathname.includes("/session") && !pathname.includes("/get-session")) ||
      pathname.includes("/invite")) {
      return checkRateLimit(request, RATE_LIMITS.AUTH);
    }
    if (pathname.includes("/contact")) {
      return checkRateLimit(request, RATE_LIMITS.CONTACT);
    }
  }

  if (pathname.includes("/bulk")) {
    return checkRateLimit(request, RATE_LIMITS.BULK);
  }
  return checkRateLimit(request, RATE_LIMITS.API);
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hostname = request.headers.get("host") || "";

  // Bypass middleware entirely for webhooks - they need the raw request body and check their own
  // signatures
  // Handle both with and without trailing slash
  if (/^\/api\/(stripe|resend)\/webhook\/?$/.test(pathname)) {
    return NextResponse.next({
      request: {
        headers: request.headers,
      },
    });
  }

  // Apply rate limiting to API routes
  if (pathname.startsWith("/api/")) {
    const rateLimitResponse = await rateLimitApi(request, pathname);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }
  }

  // Extract subdomain
  // "www" is the marketing site, not a church
  const hostSubdomain = extractSubdomain(hostname);
  const subdomain = hostSubdomain === "www" ? null : hostSubdomain;

  // Check if this is a public route
  // On subdomain, "/" is still public (for login), but page component will redirect authenticated users
  const isPublicRoute =
    matchesRoute(pathname, PUBLIC_ROUTES) || PUBLIC_FILE_PATTERN.test(pathname);
  const isNoSubscriptionRoute = matchesRoute(pathname, NO_SUBSCRIPTION_ROUTES);

  // Handle root domain - church pages only exist on a church's subdomain
  if (!subdomain && !pathname.startsWith("/api/") && !isPublicRoute && !isNoSubscriptionRoute) {
    // Redirect unknown routes on root domain to home
    const homeUrl = new URL("/", request.url);
    return NextResponse.redirect(homeUrl);
  }
  
  // Ensure /api/user routes are allowed through on root domain
  if (!subdomain && pathname.startsWith("/api/user")) {
    // Allow through without Supabase auth check (better-auth handles its own auth)
    return NextResponse.next({
      request: {
        headers: request.headers,
      },
    });
  }

  // For public routes on root domain, allow through
  if (!subdomain && isPublicRoute) {
    let supabaseResponse = NextResponse.next({
      request: {
        headers: request.headers,
      },
    });

    const supabase = createServerClient(
      supabaseUrl!,
      supabaseKey!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) =>
              request.cookies.set(name, value)
            );
            supabaseResponse = NextResponse.next({
              request,
            });
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            );
          },
        },
      }
    );

    await supabase.auth.getUser();
    return supabaseResponse;
  }

  // For subdomain routes, look up church
  if (subdomain) {
    const church = await getChurchBySubdomain(subdomain);

    // If no church is found, pages load without data: every API route needs a church. Don't
    // redirect to "/" here, as it sends signed-in users to /setup, which would loop.

    // Handle subdomain root path - redirect to /dashboard or /setup based on subscription
    // Allow "/" through if login=true query param is present (to break redirect loop for unauthenticated users)
    if (church && pathname === "/") {
      const loginParam = request.nextUrl.searchParams.get("login");
      if (loginParam !== "true") {
        // Check for better-auth session cookie before redirecting.
        // Uses better-auth's own helper so this stays correct regardless of the
        // "__Secure-" prefix better-auth adds in production (useSecureCookies).
        const hasBetterAuthSession = getSessionCookie(request) !== null;

        // Only redirect authenticated users
        if (hasBetterAuthSession) {
          // Only redirect if not coming from auth-layout redirect
          if (isSetupComplete(church)) {
            // Setup complete - redirect to dashboard
            const dashboardUrl = new URL("/dashboard", request.url);
            return NextResponse.redirect(dashboardUrl);
          } else {
            // Setup not complete - redirect to setup
            const setupUrl = new URL(SETUP_ROUTE, request.url);
            return NextResponse.redirect(setupUrl);
          }
        }
        // If no session, let the page component handle redirect to login
      }
    }

    // Check setup completion for protected routes
    // Allow /setup route and public routes through without setup check
    const isSetupRoute = pathname === SETUP_ROUTE;
    const isDashboardRoute = pathname === "/dashboard";
    const isReturningFromCheckout =
      request.nextUrl.searchParams.get("checkout") === "success";

    // Block access to protected routes unless the church has access (see isSetupComplete).
    // API routes check this too, in getAuthContext.
    // Exception: /dashboard?checkout=success - user returning from Stripe checkout;
    // dashboard polls for webhook and redirects once subscription is active.
    const canAccessWithoutSetup = isDashboardRoute && isReturningFromCheckout;

    if (
      church &&
      !isPublicRoute &&
      !isNoSubscriptionRoute &&
      !pathname.startsWith("/api/")
    ) {
      if (!isSetupComplete(church) && !canAccessWithoutSetup) {
        const setupUrl = new URL(SETUP_ROUTE, request.url);
        return NextResponse.redirect(setupUrl);
      }
    }

    // If on /setup route and setup is complete, redirect to dashboard
    if (church && isSetupRoute && isSetupComplete(church)) {
      const dashboardUrl = new URL("/dashboard", request.url);
      return NextResponse.redirect(dashboardUrl);
    }

    // Create response with tenant context
    let supabaseResponse = NextResponse.next({
      request: {
        headers: new Headers(request.headers),
      },
    });

    // Set church ID in headers for downstream use
    if (church) {
      supabaseResponse.headers.set("x-church-id", church.id);
    }

    const supabase = createServerClient(
      supabaseUrl!,
      supabaseKey!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) =>
              request.cookies.set(name, value)
            );
            supabaseResponse = NextResponse.next({
              request: {
                headers: new Headers(request.headers),
              },
            });
            if (church) {
              supabaseResponse.headers.set("x-church-id", church.id);
            }
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            );
          },
        },
      }
    );

    // Refresh session if expired - required for Server Components
    await supabase.auth.getUser();

    return supabaseResponse;
  }

  // Default: continue
  let supabaseResponse = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(
    supabaseUrl!,
    supabaseKey!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  await supabase.auth.getUser();
  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * Feel free to modify this pattern to include more paths.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}

