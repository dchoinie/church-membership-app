/**
 * Where a signed-in user goes next. The one place this is decided: every flow (signing in, the
 * 2FA code, accepting an invitation, switching church, "Go to my church") ends at /continue,
 * which calls decideDestination. See app/(public)/continue/route.ts.
 */
import { mustSetUp2FA, type AccountSecurityFields } from "@/lib/account-security";
import { extractSubdomain } from "@/lib/tenant-context";

/** Remembers the church last opened through /continue, so people in several skip the picker */
export const LAST_CHURCH_COOKIE = "last_church";
export const LAST_CHURCH_MAX_AGE = 60 * 60 * 24 * 365; // a year, in seconds

export interface ContinueChurch {
  subdomain: string;
  hasAccess: boolean; // paid, or within the grace period (isSetupComplete)
}

export interface ContinueInput {
  user: AccountSecurityFields | null; // null when signed out
  churches: ContinueChurch[]; // the churches the user belongs to
  requested: string | null; // ?church=, from the picker, an invitation or the church switcher
  current: string | null; // the church site the request came in on
  remembered: string | null; // the last-church cookie
  next: string | null; // ?next=, a page to open in the church
}

export type ContinueDestination =
  | { kind: "sign-in" }
  | { kind: "verify-email" }
  | { kind: "choose" } // the church picker; it also covers belonging to no church
  | { kind: "church"; subdomain: string; path: string };

/** Only a page path on the same site, so ?next= can't send anyone elsewhere */
export function safeNextPath(next: string | null): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return null;
  }
  return next.startsWith("/continue") ? null : next;
}

export function decideDestination(input: ContinueInput): ContinueDestination {
  const { user, churches } = input;
  if (!user) return { kind: "sign-in" };
  if (!user.emailVerified) return { kind: "verify-email" };

  // The first of these the user still belongs to. A cookie or link for a church they've since
  // left is ignored.
  const find = (subdomain: string | null) =>
    subdomain ? churches.find((c) => c.subdomain === subdomain) : undefined;
  const church =
    find(input.requested) ??
    find(input.current) ??
    find(input.remembered) ??
    (churches.length === 1 ? churches[0] : undefined);
  if (!church) return { kind: "choose" };

  let path: string;
  if (mustSetUp2FA(user)) {
    path = "/setup-2fa";
  } else if (!church.hasAccess) {
    path = "/setup"; // admins pay there; others are told the church's access is paused
  } else {
    path = safeNextPath(input.next) ?? "/dashboard";
  }
  return { kind: "church", subdomain: church.subdomain, path };
}

/**
 * The parts of the site address that church addresses are built from. "www" counts as the main
 * site. Works for simplechurchtools.com, localhost and lvh.me.
 */
function getSiteParts(url: URL): { baseHostname: string; port: string } {
  const subdomain = extractSubdomain(url.hostname);
  const baseHostname = subdomain
    ? url.hostname.slice(subdomain.length + 1)
    : url.hostname;
  return { baseHostname, port: url.port ? `:${url.port}` : "" };
}

/** True for local development addresses, where there's no www and no shared cookie domain */
function isLocalBase(baseHostname: string): boolean {
  return baseHostname === "localhost" || baseHostname === "127.0.0.1";
}

/** Address of the main site, where sign-in and the picker live */
export function getRootOrigin(url: URL): string {
  const { baseHostname, port } = getSiteParts(url);
  // The live site is served from www (the bare domain redirects there)
  const host =
    isLocalBase(baseHostname) || baseHostname === "lvh.me" ? baseHostname : `www.${baseHostname}`;
  return `${url.protocol}//${host}${port}`;
}

/** Address of a church's own site */
export function getChurchOrigin(url: URL, subdomain: string): string {
  const { baseHostname, port } = getSiteParts(url);
  return `${url.protocol}//${subdomain}.${baseHostname}${port}`;
}

/**
 * Domain for the last-church cookie: shared by the main site and every church site, so switching
 * church on one site is remembered on the main site. Locally, the cookie stays on one site.
 */
export function getLastChurchCookieDomain(url: URL): string | undefined {
  const { baseHostname } = getSiteParts(url);
  return isLocalBase(baseHostname) ? undefined : `.${baseHostname}`;
}
