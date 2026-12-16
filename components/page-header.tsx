import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/**
 * Title bar for logged-in pages. Keep `description` to one short sentence, and put the
 * page's main action last in `actions`, where it sits at the right edge.
 */
export function PageHeader({
  icon: Icon,
  title,
  description,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 border-b pb-5 md:pb-6 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
      <div className="flex min-w-0 items-center gap-4">
        <span className="hidden size-12 shrink-0 items-center justify-center rounded-xl border bg-card text-primary shadow-xs sm:flex">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-2xl md:text-[1.75rem]">{title}</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            {description}
          </p>
        </div>
      </div>
      {actions && (
        // Button icons on these pages carry their own margin on top of the button's gap
        <div className="flex flex-wrap gap-2 lg:shrink-0 lg:justify-end [&>button]:grow sm:[&>button]:grow-0 [&>button>svg]:mr-0">
          {actions}
        </div>
      )}
    </header>
  );
}
