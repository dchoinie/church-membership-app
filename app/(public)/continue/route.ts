import { NextResponse, type NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { churches } from "@/db/schema";
import { user } from "@/auth-schema";
import { getUserChurches } from "@/lib/tenant-db";
import { isSetupComplete } from "@/lib/setup-helpers";
import { extractSubdomain } from "@/lib/tenant-context";
import {
  decideDestination,
  getChurchOrigin,
  getLastChurchCookieDomain,
  getRootOrigin,
  LAST_CHURCH_COOKIE,
  LAST_CHURCH_MAX_AGE,
  type ContinueChurch,
} from "@/lib/continue";
import type { AccountSecurityFields } from "@/lib/account-security";

export const dynamic = "force-dynamic";

/**
 * Sends the user to the right page for them: sign-in, email verification, their church's 2FA
 * setup, dashboard or payment setup, or the church picker. Every flow that ends with the user in
 * a church goes through here; the rules are in lib/continue.ts.
 *
 * Optional query: ?church=<subdomain> to open that church (only if the user belongs to it) and
 * ?next=/path to open a page in it.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;

  const session = await auth.api.getSession({ headers: request.headers });

  let account: AccountSecurityFields | null = null;
  let memberChurches: ContinueChurch[] = [];

  if (session?.user) {
    const record = await db.query.user.findFirst({
      where: eq(user.id, session.user.id),
      columns: {
        emailVerified: true,
        requires2FASetup: true,
        twoFactorEnabled: true,
        twoFactorExempt: true,
      },
    });
    if (record) {
      account = {
        emailVerified: record.emailVerified,
        requires2FASetup: record.requires2FASetup ?? false,
        twoFactorEnabled: record.twoFactorEnabled ?? false,
        twoFactorExempt: record.twoFactorExempt ?? false,
      };

      const memberships = await getUserChurches(session.user.id);
      if (memberships.length > 0) {
        const rows = await db.query.churches.findMany({
          where: inArray(churches.id, memberships.map((m) => m.churchId)),
        });
        memberChurches = rows
          .filter((c) => c.subdomain)
          .map((c) => ({ subdomain: c.subdomain, hasAccess: isSetupComplete(c) }));
      }
    }
  }

  const hostSubdomain = extractSubdomain(url.hostname);
  const destination = decideDestination({
    user: account,
    churches: memberChurches,
    requested: url.searchParams.get("church"),
    current: hostSubdomain === "www" ? null : hostSubdomain,
    remembered: request.cookies.get(LAST_CHURCH_COOKIE)?.value ?? null,
    next: url.searchParams.get("next"),
  });

  const rootOrigin = getRootOrigin(url);
  let response: NextResponse;
  switch (destination.kind) {
    case "sign-in":
      response = NextResponse.redirect(`${rootOrigin}/?login=true`);
      break;
    case "verify-email":
      response = NextResponse.redirect(`${rootOrigin}/verify-email`);
      break;
    case "choose":
      response = NextResponse.redirect(`${rootOrigin}/continue/choose`);
      break;
    case "church":
      response = NextResponse.redirect(
        `${getChurchOrigin(url, destination.subdomain)}${destination.path}`
      );
      response.cookies.set(LAST_CHURCH_COOKIE, destination.subdomain, {
        domain: getLastChurchCookieDomain(url),
        path: "/",
        maxAge: LAST_CHURCH_MAX_AGE,
        sameSite: "lax",
        secure: url.protocol === "https:",
        httpOnly: true,
      });
      break;
  }

  response.headers.set("Cache-Control", "no-store");
  return response;
}
