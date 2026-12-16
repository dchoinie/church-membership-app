import Link from "next/link";
import type { LucideIcon } from "lucide-react";

export function SidebarNavLink({
  href,
  label,
  icon: Icon,
  isActive,
  onNavigate,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  isActive: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={isActive ? "page" : undefined}
      className={`relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
        isActive
          ? "bg-sidebar-primary text-sidebar-primary-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-gold"
          : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      }`}
    >
      <Icon
        className={`size-4 shrink-0 ${isActive ? "text-gold-light" : "opacity-75"}`}
      />
      {label}
    </Link>
  );
}
