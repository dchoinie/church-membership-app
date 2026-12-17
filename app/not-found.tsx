import Link from "next/link";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/error-state";

export const metadata = {
  title: "Page not found | Simple Church Tools",
};

export default function NotFound() {
  return (
    <ErrorState
      icon={Compass}
      eyebrow="404"
      title="We couldn't find that page"
      description={
        <p>The link may be out of date, or the page may have moved. Check the address and try again.</p>
      }
      actions={
        // "/" sends signed-in users on a church's site on to their dashboard
        <Button asChild>
          <Link href="/">Go to home page</Link>
        </Button>
      }
    />
  );
}
