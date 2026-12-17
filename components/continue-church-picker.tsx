"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChurchSelector } from "@/components/church-selector";
import { authClient } from "@/lib/auth-client";
import { continueToChurch } from "@/lib/church-navigation";

interface PickerChurch {
  id: string;
  name: string;
  subdomain: string;
  role: string;
  logoUrl: string | null;
  primaryColor: string | null;
}

/** The church list on /continue/choose. Picking one goes back through /continue, which remembers it. */
export function ContinueChurchPicker({ churches }: { churches: PickerChurch[] }) {
  const [isLeaving, setIsLeaving] = useState(false);

  return (
    <ChurchSelector
      churches={churches}
      isLoading={isLeaving}
      onSelect={(church) => {
        setIsLeaving(true);
        continueToChurch({ church: church.subdomain });
      }}
    />
  );
}

/** Sign out and return to the home page */
export function ContinueSignOutButton() {
  const [isSigningOut, setIsSigningOut] = useState(false);

  return (
    <Button
      variant="outline"
      disabled={isSigningOut}
      onClick={async () => {
        setIsSigningOut(true);
        try {
          await authClient.signOut();
        } finally {
          window.location.href = "/";
        }
      }}
    >
      <LogOut className="size-4" />
      Sign out
    </Button>
  );
}
