/** Browser helpers for joining a church from an invitation */

import { apiFetch } from "@/lib/api-client";
import { continueToChurch } from "@/lib/church-navigation";

const PENDING_INVITE_KEY = "pendingInviteCode";

/** What the API returns once someone has joined a church */
export interface JoinedChurch {
  churchName: string;
  subdomain: string;
  hasAccess: boolean;
  requires2FASetup: boolean;
}

/**
 * Remember the invitation being accepted. Signing in with 2FA leaves the page to ask for the
 * code, and /setup-2fa finishes accepting the invitation afterwards.
 */
export function setPendingInvite(inviteCode: string): void {
  sessionStorage.setItem(PENDING_INVITE_KEY, inviteCode);
}

/** The remembered invitation code, if any. Forgets it, so it's only tried once. */
export function takePendingInvite(): string | null {
  const inviteCode = sessionStorage.getItem(PENDING_INVITE_KEY);
  sessionStorage.removeItem(PENDING_INVITE_KEY);
  return inviteCode;
}

/** Accept an invitation as the signed-in user. Throws an error with a message to show. */
export async function acceptInviteAsCurrentUser(inviteCode: string): Promise<JoinedChurch> {
  const response = await apiFetch("/api/invite/accept", {
    method: "POST",
    body: JSON.stringify({ inviteCode }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Failed to accept the invitation");
  }
  return data;
}

/** Go to the church the user just joined (/continue picks 2FA setup, dashboard or payment setup) */
export function goToJoinedChurch(church: JoinedChurch): void {
  continueToChurch({ church: church.subdomain });
}
