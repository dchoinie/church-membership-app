"use client";

import { useState } from "react";
import { format } from "date-fns";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { openBillingPortal } from "@/lib/billing-portal";
import { usePermissions } from "@/lib/hooks/use-permissions";
import type { Church } from "@/lib/hooks/use-church";
import { getGracePeriodEnd } from "@/lib/setup-helpers";
import { cn } from "@/lib/utils";

const DAY_MS = 24 * 60 * 60 * 1000;
const URGENT_DAYS = 3;

/**
 * Warns that the church's payment failed and when access ends. Can't be dismissed: it goes away
 * once the payment goes through. Admins can fix it, so they see it from the start; everyone else
 * only sees it in the last few days, when it's about to affect them.
 */
export function PaymentFailedBanner({ church }: { church: Church | null }) {
  const { canManageUsers: isAdmin, isLoading } = usePermissions();
  const [isOpening, setIsOpening] = useState(false);

  if (!church || church.subscriptionStatus !== "past_due" || isLoading) return null;

  const endsAt = getGracePeriodEnd(church.pastDueSince);
  const daysLeft = endsAt ? Math.max(0, Math.ceil((endsAt.getTime() - Date.now()) / DAY_MS)) : null;
  const isUrgent = daysLeft !== null && daysLeft <= URGENT_DAYS;

  if (!isAdmin && !isUrgent) return null;

  const deadline = endsAt ? format(endsAt, "EEEE, MMMM d") : null;
  const timeLeft =
    daysLeft === null ? "" : daysLeft <= 1 ? " (less than a day left)" : ` (${daysLeft} days left)`;

  const handleUpdatePayment = async () => {
    setIsOpening(true);
    try {
      await openBillingPortal();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't open the billing page.");
      setIsOpening(false);
    }
  };

  return (
    <div
      role={isUrgent ? "alert" : "status"}
      className={cn(
        "mb-6 flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center",
        isUrgent
          ? "border-destructive/40 bg-destructive/10"
          : "border-amber-500/40 bg-amber-50 dark:bg-amber-950/30",
      )}
    >
      <div className="flex flex-1 gap-3">
        <AlertTriangle
          aria-hidden
          className={cn(
            "mt-0.5 size-5 shrink-0",
            isUrgent ? "text-destructive" : "text-amber-600 dark:text-amber-400",
          )}
        />
        <div className="space-y-0.5 text-sm">
          <p className="font-semibold text-foreground">
            {isUrgent && isAdmin
              ? "Your church is about to lose access"
              : isUrgent
                ? "Access may be paused soon"
                : "Your last payment didn't go through"}
          </p>
          <p className="text-foreground/80">
            {isAdmin ? (
              <>
                {isUrgent && "Your last payment didn't go through. "}
                Update your payment details
                {deadline ? ` by ${deadline}${timeLeft}` : ""} to keep using Simple Church Tools. Your
                data is safe.
              </>
            ) : (
              <>
                There&apos;s a problem with your church&apos;s payment. Please ask a church admin to
                update it{deadline ? ` by ${deadline}` : ""}.
              </>
            )}
          </p>
        </div>
      </div>
      {isAdmin && (
        <Button
          variant={isUrgent ? "destructive" : "default"}
          onClick={handleUpdatePayment}
          disabled={isOpening}
          className="w-full shrink-0 cursor-pointer sm:w-auto"
        >
          {isOpening && <Loader2 className="mr-2 size-4 animate-spin" />}
          Update Payment Details
        </Button>
      )}
    </div>
  );
}
