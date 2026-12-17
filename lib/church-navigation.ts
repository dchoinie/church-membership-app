/**
 * Sending a signed-in user on to their church (browser only). The decision is made on the server
 * by /continue (app/(public)/continue/route.ts, rules in lib/continue.ts); this only goes there.
 *
 * /continue is relative, so on a church's own site that church is preferred, and on the main site
 * the user's remembered or only church is used, or they're asked to pick.
 */
export function continueToChurch(options: { church?: string; next?: string } = {}): void {
  const params = new URLSearchParams();
  if (options.church) params.set("church", options.church);
  if (options.next) params.set("next", options.next);
  const query = params.toString();
  window.location.href = `/continue${query ? `?${query}` : ""}`;
}
