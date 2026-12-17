/**
 * Sending a signed-in user to their church's own site (browser only). Used after signing in,
 * after the 2FA code, and after accepting an invitation.
 */

/** What the app needs to know to pick the right page on a church's site */
export interface ChurchDestination {
  subdomain: string;
  hasAccess?: boolean; // the church has paid; false sends admins to /setup
  requires2FASetup?: boolean; // the user still has to set up 2FA
}

/** A church as GET /api/user/church-subdomain lists it, for the church picker */
export interface SignInChurch {
  id: string;
  name: string;
  subdomain: string;
  role: string;
  logoUrl?: string | null;
  primaryColor?: string | null;
  hasAccess?: boolean;
}

/** Root hostname of whichever site the user is on: "simplechurchtools.com", "localhost", "lvh.me" */
function getRootHostname(hostname: string): string {
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost")) {
    return "localhost";
  }
  return hostname.split(".").slice(-2).join(".");
}

/** True on the main site (with or without www), where no church is selected */
export function isOnRootDomain(): boolean {
  const { hostname } = window.location;
  const root = getRootHostname(hostname);
  return hostname === root || hostname === `www.${root}` || hostname === "127.0.0.1";
}

/** Address of a page on a church's own site, from whichever site the user is on now */
export function getChurchUrl(subdomain: string, path: string): string {
  const { protocol, hostname, port } = window.location;
  return `${protocol}//${subdomain}.${getRootHostname(hostname)}${port ? `:${port}` : ""}${path}`;
}

/** The church's 2FA setup if the user still needs it, else its dashboard, or setup if unpaid */
export function getChurchStartPath(church: ChurchDestination): string {
  if (church.requires2FASetup) return "/setup-2fa";
  return church.hasAccess ? "/dashboard" : "/setup";
}

/** Full page load into the church's site (its session and data load there) */
export function goToChurch(church: ChurchDestination): void {
  window.location.href = getChurchUrl(church.subdomain, getChurchStartPath(church));
}

export type SignInDestination =
  | { kind: "church"; church: ChurchDestination }
  | { kind: "choose"; churches: SignInChurch[]; requires2FASetup: boolean };

/**
 * Where a user who just signed in should go: straight to their church, or a choice when they
 * belong to several. Throws with the server's message when the lookup fails.
 */
export async function getSignInDestination(): Promise<SignInDestination> {
  const response = await fetch("/api/user/church-subdomain", { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "We couldn't find your church. Please try again.");
  }

  const requires2FASetup = data.requires2FASetup ?? false;
  if (data.multipleChurches && Array.isArray(data.churches) && data.churches.length > 1) {
    return { kind: "choose", churches: data.churches, requires2FASetup };
  }
  return {
    kind: "church",
    church: { subdomain: data.subdomain, hasAccess: data.hasAccess, requires2FASetup },
  };
}
