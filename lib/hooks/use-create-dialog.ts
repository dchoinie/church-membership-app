"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Open state for a page's "create" dialog. Starts open when the page is reached with
 * ?new=1 (the dashboard task buttons), then drops the parameter so that a refresh
 * doesn't open the dialog again.
 */
export function useCreateDialog() {
  const searchParams = useSearchParams();
  const requested = searchParams.get("new") === "1";
  const [open, setOpen] = useState(requested);

  useEffect(() => {
    if (!requested) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("new");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [requested]);

  return [open, setOpen] as const;
}
