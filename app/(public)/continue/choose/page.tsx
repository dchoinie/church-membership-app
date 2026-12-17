import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { inArray } from "drizzle-orm";
import { Building2 } from "lucide-react";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { churches } from "@/db/schema";
import { getUserChurches } from "@/lib/tenant-db";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ContinueChurchPicker,
  ContinueSignOutButton,
} from "@/components/continue-church-picker";
import { SUPPORT_EMAIL } from "@/components/error-state";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Choose your church | Simple Church Tools",
  robots: { index: false },
};

/**
 * The church picker, for users in several churches with none remembered, and the page for
 * accounts that no longer belong to any church. /continue sends people here.
 */
export default async function ChooseChurchPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) redirect("/?login=true");

  const memberships = await getUserChurches(session.user.id);
  const roleByChurch = new Map(memberships.map((m) => [m.churchId, m.role]));
  const rows =
    memberships.length > 0
      ? await db.query.churches.findMany({
          where: inArray(churches.id, memberships.map((m) => m.churchId)),
          columns: { id: true, name: true, subdomain: true, logoUrl: true, primaryColor: true },
        })
      : [];
  const memberChurches = rows
    .filter((c) => c.subdomain)
    .map((c) => ({ ...c, role: roleByChurch.get(c.id) ?? "viewer" }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <main className="flex min-h-[70vh] items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl border bg-card text-primary shadow-xs">
              <Building2 className="size-5" />
            </span>
            <div>
              <CardTitle className="text-xl">
                {memberChurches.length > 0 ? "Choose your church" : "No church on this account"}
              </CardTitle>
              <CardDescription>Signed in as {session.user.email}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {memberChurches.length > 0 ? (
            <ContinueChurchPicker churches={memberChurches} />
          ) : (
            <p className="text-sm text-muted-foreground">
              Your account isn&apos;t part of a church right now. If you were removed by mistake,
              ask your church&apos;s admin to invite you again, or contact us at{" "}
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="font-medium text-primary underline underline-offset-4"
              >
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
          )}
          <div className="flex justify-center">
            <ContinueSignOutButton />
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
