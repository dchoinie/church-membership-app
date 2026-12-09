/**
 * Back up one church's services and attendance records to a JSON file, so they can be
 * restored with scripts/restore-church-attendance.ts (e.g. if an import goes wrong).
 * Read-only: changes nothing in the database.
 *
 * Usage: tsx scripts/backup-church-attendance.ts <subdomain or churchId> [outputDir]
 * Output: backups/attendance-<subdomain>-<timestamp>.json (backups/ is git-ignored: it holds member data)
 */

import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq, or, inArray } from "drizzle-orm";

import { db } from "../db";
import { attendance, churches, services } from "../db/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main() {
  const [target, outputDir = "backups"] = process.argv.slice(2);
  if (!target) {
    console.error("Usage: tsx scripts/backup-church-attendance.ts <subdomain or churchId> [outputDir]");
    process.exit(1);
  }

  const church = await db.query.churches.findFirst({
    where: UUID.test(target) ? or(eq(churches.id, target), eq(churches.subdomain, target)) : eq(churches.subdomain, target),
  });
  if (!church) {
    console.error(`No church found for "${target}"`);
    process.exit(1);
  }

  const churchServices = await db.select().from(services).where(eq(services.churchId, church.id));

  // Attendance belongs to the church through its services
  const serviceIds = churchServices.map((s) => s.id);
  const churchAttendance: (typeof attendance.$inferSelect)[] = [];
  for (let i = 0; i < serviceIds.length; i += 500) {
    const batch = serviceIds.slice(i, i + 500);
    churchAttendance.push(...(await db.select().from(attendance).where(inArray(attendance.serviceId, batch))));
  }

  const createdAt = new Date();
  const backup = {
    kind: "church-attendance-backup",
    version: 1,
    createdAt: createdAt.toISOString(),
    church: { id: church.id, name: church.name, subdomain: church.subdomain },
    counts: { services: churchServices.length, attendance: churchAttendance.length },
    services: churchServices,
    attendance: churchAttendance,
  };

  mkdirSync(outputDir, { recursive: true });
  const stamp = createdAt.toISOString().replace(/[:.]/g, "-");
  const file = path.resolve(outputDir, `attendance-${church.subdomain}-${stamp}.json`);
  writeFileSync(file, JSON.stringify(backup, null, 2));

  const dates = churchServices.map((s) => s.serviceDate).sort();
  console.log(`Church: ${church.name} (${church.subdomain}, ${church.id})`);
  console.log(`Services: ${churchServices.length}${dates.length ? ` (${dates[0]} to ${dates[dates.length - 1]})` : ""}`);
  console.log(`Attendance records: ${churchAttendance.length}`);
  console.log(`Saved to: ${file}`);
  process.exit(0);
}

main().catch((error) => {
  console.error("Backup failed:", error);
  process.exit(1);
});
