"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, SUPPORT_EMAIL } from "@/components/error-state";

/** Shown when a page crashes. Renders inside the root layout, so the sidebar stays usable. */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <ErrorState
      icon={TriangleAlert}
      eyebrow="Something went wrong"
      title="This page didn't load"
      description={
        <p>
          Your data is safe. Try again, and if the problem continues, let us know at{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-primary underline underline-offset-4">
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      }
      actions={
        <>
          <Button onClick={reset}>
            <RotateCcw className="size-4" />
            Try again
          </Button>
          <Button variant="outline" asChild>
            <Link href="/">Go to home page</Link>
          </Button>
        </>
      }
      footnote={error.digest && <>Reference code: <span className="font-mono">{error.digest}</span></>}
    />
  );
}
