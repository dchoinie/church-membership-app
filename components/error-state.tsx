import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export const SUPPORT_EMAIL = "support@simplechurchtools.com";

/**
 * Full-height message for error and not-found pages. Kept free of hooks and app context so it
 * can also render in global-error, where the root layout isn't available.
 */
export function ErrorState({
  icon: Icon,
  eyebrow,
  title,
  description,
  actions,
  footnote,
}: {
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  description: ReactNode;
  actions: ReactNode;
  footnote?: ReactNode;
}) {
  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4 py-16">
      <div className="flex max-w-md flex-col items-center text-center">
        <span className="flex size-14 items-center justify-center rounded-2xl border bg-card text-primary shadow-xs">
          <Icon className="size-6" />
        </span>
        <p className="mt-6 text-xs font-semibold uppercase tracking-[0.2em] text-gold-dark dark:text-gold">
          {eyebrow}
        </p>
        <h1 className="mt-2 font-heading text-3xl text-foreground sm:text-4xl">{title}</h1>
        <div className="mt-3 text-balance text-muted-foreground">{description}</div>
        <div className="mt-8 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:justify-center">
          {actions}
        </div>
        {footnote && <div className="mt-8 text-xs text-muted-foreground">{footnote}</div>}
      </div>
    </div>
  );
}
