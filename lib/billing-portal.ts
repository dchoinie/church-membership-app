import { apiFetch } from "@/lib/api-client";

/** Send the user to Stripe's billing portal, returning to the current page. Throws on failure. */
export async function openBillingPortal(): Promise<void> {
  const response = await apiFetch("/api/stripe/portal", {
    method: "POST",
    body: JSON.stringify({ returnUrl: window.location.href }),
  });
  const data = await response.json();

  if (!response.ok || !data.url) {
    throw new Error(data.error || "Couldn't open the billing page. Please try again.");
  }
  window.location.href = data.url;
}
