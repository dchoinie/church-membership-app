"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { Source_Serif_4, Inter } from "next/font/google";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState, SUPPORT_EMAIL } from "@/components/error-state";
import "./globals.css";

const sourceSerif = Source_Serif_4({
  variable: "--font-heading",
  subsets: ["latin"],
  display: "swap",
  weight: ["400", "600"],
});

const inter = Inter({
  variable: "--font-body",
  subsets: ["latin"],
  display: "swap",
});

/**
 * Shown when the root layout itself fails. It replaces the whole page, so it brings its own
 * <html>, styles and fonts, and uses plain links (the app's router may be what broke).
 */
export default function GlobalError({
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
    <html lang="en">
      <body className={`${sourceSerif.variable} ${inter.variable} antialiased`}>
        <title>Something went wrong | Simple Church Tools</title>
        <main className="min-h-screen bg-background">
          <ErrorState
            icon={TriangleAlert}
            eyebrow="Something went wrong"
            title="Simple Church Tools didn't load"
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
                  <a href="/">Go to home page</a>
                </Button>
              </>
            }
            footnote={error.digest && <>Reference code: <span className="font-mono">{error.digest}</span></>}
          />
        </main>
      </body>
    </html>
  );
}
