"use client";

import { useEffect, useState, startTransition } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Settings, Menu, HelpCircle, Loader2, LayoutDashboard, Users, DollarSign, CalendarCheck, BarChart3, FileText, Shield, ShieldCheck } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { UserMenu } from "@/components/user-menu";
import { AdminSidebar } from "@/components/admin-sidebar";
import { ChurchLoadingIndicator } from "@/components/ui/church-loading";
import { ChurchSwitcher } from "@/components/church-switcher";
import { PaymentFailedBanner } from "@/components/payment-failed-banner";
import { ChurchMark } from "@/components/church-mark";
import { SidebarNavLink } from "@/components/sidebar-nav-link";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/lib/hooks/use-permissions";
import { mustSetUp2FA } from "@/lib/account-security";
import { useChurch } from "@/lib/hooks/use-church";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { PageTransition } from "@/components/page-transition";

interface Church {
  id: string;
  name: string;
  logoUrl: string | null;
  primaryColor: string | null;
}

const navSections = [
  {
    label: "Manage",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      { label: "Member Directory", href: "/membership", icon: Users },
      { label: "Giving", href: "/giving", icon: DollarSign },
      { label: "Attendance", href: "/attendance", icon: CalendarCheck },
    ],
  },
  {
    label: "Insights",
    items: [
      { label: "Analytics", href: "/analytics", icon: BarChart3 },
      { label: "Reports", href: "/reports", icon: FileText },
    ],
  },
];

const publicRoutes = ["/", "/login", "/forgot-password", "/reset-password", "/verify-email", "/privacy", "/terms", "/about", "/continue/choose"];
const setupRoutes = ["/setup", "/setup-2fa"];
const adminRoutesPrefix = "/admin";

// Sidebar content component
function SidebarContent({
  pathname,
  onNavigate,
  church,
  hideNavLinks,
}: {
  pathname: string;
  onNavigate: () => void;
  church: Church | null;
  hideNavLinks?: boolean;
}) {
  const { canManageUsers, isSuperAdmin, isLoading: permissionsLoading } = usePermissions();
  const churchName = church?.name || "Simple Church Tools";
  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(href + "/");

  return (
    <>
      <div className="border-b border-sidebar-border px-3 py-4 shrink-0 space-y-3">
        <div className="flex items-center gap-3 px-3">
          <ChurchMark church={church} className="size-9 rounded-lg" />
          <div className="min-w-0">
            <div className="text-sm font-semibold leading-snug text-sidebar-accent-foreground">
              {churchName}
            </div>
            {church && (
              <div className="text-xs opacity-70">Simple Church Tools</div>
            )}
          </div>
        </div>
        <ChurchSwitcher />
      </div>
      <nav className="flex flex-1 flex-col px-3 py-4 overflow-y-auto">
        {hideNavLinks ? (
          // Setup mode - no nav links until subscription is active
          <div className="mt-auto">
            <UserMenu />
          </div>
        ) : permissionsLoading ? (
          // Show loading state - don't show any nav items until permissions are loaded
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin opacity-70" />
          </div>
        ) : (
          // Show all nav items once permissions are loaded
          <>
            {navSections.map((section) => (
              <div key={section.label} className="mb-5 space-y-1">
                <p className="px-3 pb-1 text-xs font-medium opacity-70">
                  {section.label}
                </p>
                {section.items.map((item) => (
                  <SidebarNavLink
                    key={item.href}
                    {...item}
                    isActive={isActive(item.href)}
                    onNavigate={onNavigate}
                  />
                ))}
              </div>
            ))}
            <div className="mt-auto space-y-1">
              <p className="px-3 pb-1 text-xs font-medium opacity-70">
                {/* Without admin access, Support is the only link here */}
                {canManageUsers || isSuperAdmin ? "Settings & Support" : "Help"}
              </p>
              {canManageUsers && (
                <SidebarNavLink
                  href="/settings"
                  label="Church Settings"
                  icon={Settings}
                  isActive={isActive("/settings")}
                  onNavigate={onNavigate}
                />
              )}
              {(canManageUsers || isSuperAdmin) && (
                <SidebarNavLink
                  href="/manage-admin-access"
                  label="Manage Admin Access"
                  icon={Shield}
                  isActive={isActive("/manage-admin-access")}
                  onNavigate={onNavigate}
                />
              )}
              {isSuperAdmin && (
                <SidebarNavLink
                  href="/admin"
                  label="Super Admin"
                  icon={ShieldCheck}
                  isActive={isActive("/admin")}
                  onNavigate={onNavigate}
                />
              )}
              <SidebarNavLink
                href="/support"
                label="Support"
                icon={HelpCircle}
                isActive={isActive("/support")}
                onNavigate={onNavigate}
              />
              <hr className="border-sidebar-border my-3" />
              <UserMenu />
            </div>
          </>
        )}
      </nav>
    </>
  );
}

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const { data: session, isPending } = authClient.useSession();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isPublicRoute = publicRoutes.includes(pathname);
  const isAdminRoute = pathname === adminRoutesPrefix || pathname.startsWith(adminRoutesPrefix + "/");
  const isAuthenticated = !!session?.user;
  // Disable church fetch for admin routes (no church context) and public routes
  const { church } = useChurch(!isPublicRoute && !isAdminRoute);

  // Close mobile menu when route changes
  useEffect(() => {
    startTransition(() => {
      setMobileMenuOpen(false);
    });
  }, [pathname]);

  const isSetupRoute = setupRoutes.includes(pathname);

  // Add/remove class on body for protected routes to control overflow
  useEffect(() => {
    if (!isPublicRoute && isAuthenticated) {
      document.body.classList.add('protected-route');
    } else {
      document.body.classList.remove('protected-route');
    }
    // Cleanup on unmount
    return () => {
      document.body.classList.remove('protected-route');
    };
  }, [isPublicRoute, isAuthenticated]);

  // Redirect to 2FA setup if user must complete MFA before dashboard access
  const userWith2FA = session?.user as { requires2FASetup?: boolean; twoFactorEnabled?: boolean; twoFactorExempt?: boolean } | undefined;
  const isSetup2FARoute = pathname === "/setup-2fa";
  const mustComplete2FA = isAuthenticated && !isSetup2FARoute && mustSetUp2FA({
    requires2FASetup: userWith2FA?.requires2FASetup === true,
    twoFactorEnabled: userWith2FA?.twoFactorEnabled === true,
    twoFactorExempt: userWith2FA?.twoFactorExempt === true,
  });

  useEffect(() => {
    if (mustComplete2FA) {
      window.location.href = "/setup-2fa";
    }
  }, [mustComplete2FA]);

  // Redirect to login if not authenticated and not on public route
  // Exception: /setup-2fa?verify=1 - user has pending 2FA verification, allow without full session
  const isSetup2FAVerify = pathname === "/setup-2fa" && searchParams.get("verify") === "1";
  // Only redirect after session has finished loading (isPending === false)
  // This prevents redirect loops when session cookie is still propagating after login
  // Always redirect to root domain for login (consistent with design goal - all logins happen on root domain)
  useEffect(() => {
    if (isPending || isAuthenticated || isPublicRoute || isSetup2FAVerify) return;

    const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
    const isLocalhost = currentOrigin.includes("localhost") || currentOrigin.includes("127.0.0.1");

    const redirectToLogin = () => {
      let rootDomain: string;
      if (isLocalhost) {
        const port = typeof window !== "undefined" && window.location.port ? `:${window.location.port}` : ":3000";
        rootDomain = `http://localhost${port}`;
      } else {
        const url = new URL(currentOrigin);
        const hostname = url.hostname;
        const parts = hostname.split(".");
        const rootHostname = parts.slice(-2).join(".");
        rootDomain = `${url.protocol}//${rootHostname}${url.port ? `:${url.port}` : ""}`;
      }
      window.location.href = `${rootDomain}/?login=true`;
    };

    // In development, cookie may be set on *.localhost but useSession hasn't refetched yet after redirect.
    // Give one refetch a moment to complete before redirecting.
    if (isLocalhost && typeof window !== "undefined") {
      const t = setTimeout(() => {
        authClient.getSession().then(({ data }) => {
          if (data?.user) return; // Session found, don't redirect
          redirectToLogin();
        });
      }, 400);
      return () => clearTimeout(t);
    }

    redirectToLogin();
  }, [isPending, isAuthenticated, isPublicRoute, pathname]);

  // Show loading state only while session is being fetched
  // Exception: setup-2fa verify mode - render immediately (user has pending 2FA)
  if (isPending && !isSetup2FAVerify) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <ChurchLoadingIndicator size="lg" label="Loading..." centered />
      </div>
    );
  }

  // Setup-2FA verify-only mode - minimal layout, no sidebar
  if (isSetup2FAVerify) {
    return <PageTransition>{children}</PageTransition>;
  }

  // Public routes (login, signup, etc.) - no sidebar
  if (isPublicRoute) {
    return <PageTransition>{children}</PageTransition>;
  }

  // Admin routes - show admin sidebar (Dashboard, Churches, User avatar/logout only)
  if (isAdminRoute && isAuthenticated) {
    return (
      <div className="flex md:h-screen md:max-h-screen md:overflow-hidden flex-col md:flex-row">
        <div className="md:hidden flex items-center justify-between px-4 py-3 border-b border-sidebar-border bg-sidebar shrink-0">
          <span className="text-lg font-semibold text-sidebar-foreground">
            Super Admin
          </span>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileMenuOpen(true)}
            className="text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <Menu className="size-5" />
            <span className="sr-only">Open menu</span>
          </Button>
        </div>

        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetContent side="left" className="w-64 p-0 bg-sidebar text-sidebar-foreground border-sidebar-border [&>button]:bg-transparent!">
            <SheetHeader className="sr-only">
              <SheetTitle>Admin Menu</SheetTitle>
            </SheetHeader>
            <div className="flex h-full flex-col">
              <AdminSidebar />
            </div>
          </SheetContent>
        </Sheet>

        <aside className="hidden md:flex bg-sidebar text-sidebar-foreground border-r border-sidebar-border w-64 shrink-0 flex-col max-h-screen overflow-hidden">
          <AdminSidebar />
        </aside>

        <main className="w-full md:flex-1 md:overflow-y-auto bg-background md:min-h-0">
          <div className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8 md:py-8">
            <PageTransition>{children}</PageTransition>
          </div>
        </main>
      </div>
    );
  }

  // Setup route - show sidebar but allow access even without active subscription
  if (isSetupRoute && isAuthenticated && session?.user?.emailVerified) {
    return (
      <div className="flex md:h-screen md:max-h-screen md:overflow-hidden flex-col md:flex-row">
        {/* Mobile Header - church name only, no link (setup blocks nav until subscription active) */}
        <div className="md:hidden flex items-center justify-between px-4 py-3 border-b border-sidebar-border bg-sidebar shrink-0">
          <span className="text-lg font-semibold text-sidebar-foreground">
            {church?.name || "Simple Church Tools"}
          </span>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileMenuOpen(true)}
            className="text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <Menu className="size-5" />
            <span className="sr-only">Open menu</span>
          </Button>
        </div>

        {/* Mobile Sidebar (Sheet) */}
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetContent side="left" className="w-64 p-0 bg-sidebar text-sidebar-foreground border-sidebar-border [&>button]:bg-transparent!">
            <SheetHeader className="sr-only">
              <SheetTitle>Navigation Menu</SheetTitle>
            </SheetHeader>
            <div className="flex h-full flex-col">
              <SidebarContent pathname={pathname} onNavigate={() => setMobileMenuOpen(false)} church={church} hideNavLinks />
            </div>
          </SheetContent>
        </Sheet>

        {/* Desktop Sidebar */}
        <aside className="hidden md:flex bg-sidebar text-sidebar-foreground border-r border-sidebar-border w-64 shrink-0 flex-col max-h-screen overflow-hidden">
          <SidebarContent pathname={pathname} onNavigate={() => {}} church={church} hideNavLinks />
        </aside>

        {/* Main Content */}
        <main className="w-full md:flex-1 md:overflow-y-auto bg-background md:min-h-0">
          <div className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8 md:py-8">
            <PageTransition>{children}</PageTransition>
          </div>
        </main>
      </div>
    );
  }

  // Protected routes - show sidebar
  if (isAuthenticated) {
    return (
      <div className="flex md:h-screen md:max-h-screen md:overflow-hidden flex-col md:flex-row">
        {/* Mobile Header */}
        <div className="md:hidden flex items-center justify-between px-4 py-3 border-b border-sidebar-border bg-sidebar shrink-0">
          <Link href="/dashboard" className="text-lg font-semibold text-sidebar-foreground hover:text-sidebar-accent-foreground transition-colors">
            {church?.name || "Simple Church Tools"}
          </Link>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileMenuOpen(true)}
            className="text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <Menu className="size-5" />
            <span className="sr-only">Open menu</span>
          </Button>
        </div>

        {/* Mobile Sidebar (Sheet) */}
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetContent side="left" className="w-64 p-0 bg-sidebar text-sidebar-foreground border-sidebar-border [&>button]:bg-transparent!">
            <SheetHeader className="sr-only">
              <SheetTitle>Navigation Menu</SheetTitle>
            </SheetHeader>
            <div className="flex h-full flex-col">
              <SidebarContent pathname={pathname} onNavigate={() => setMobileMenuOpen(false)} church={church} />
            </div>
          </SheetContent>
        </Sheet>

        {/* Desktop Sidebar */}
        <aside className="hidden md:flex bg-sidebar text-sidebar-foreground border-r border-sidebar-border w-64 shrink-0 flex-col max-h-screen overflow-hidden">
          <SidebarContent pathname={pathname} onNavigate={() => {}} church={church} />
        </aside>

        {/* Main Content */}
        <main className="w-full md:flex-1 md:overflow-y-auto bg-background md:min-h-0">
          <div className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8 md:py-8">
            <PaymentFailedBanner church={church} />
            <PageTransition>{children}</PageTransition>
          </div>
        </main>
      </div>
    );
  }

  // Not authenticated and not on public route - show loading while redirecting
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="text-muted-foreground">Redirecting to login...</div>
    </div>
  );
}

