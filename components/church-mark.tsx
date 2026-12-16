import { cn } from "@/lib/utils";

/** The church's logo. Renders nothing when no logo has been set. */
export function ChurchMark({
  church,
  className,
}: {
  church: { logoUrl?: string | null } | null;
  className?: string;
}) {
  if (!church?.logoUrl) return null;

  return (
    // eslint-disable-next-line @next/next/no-img-element -- logos come from arbitrary hosts
    <img
      src={church.logoUrl}
      alt=""
      className={cn("shrink-0 bg-white object-contain", className)}
    />
  );
}
