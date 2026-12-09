/**
 * Restore one church's services and attendance to exactly what a backup from
 * scripts/backup-church-attendance.ts holds.
 *
 * - Removes services and attendance records the backup doesn't have (e.g. from an import).
 *   This includes anything entered in the app after the backup was taken.
 * - Puts back services and attendance records the backup has but the database doesn't,
 *   skipping records whose member has since been deleted.
 * Records present in both are left untouched.
 *
 * Previews by default. Nothing changes unless you add --apply.
 *
 * Usage: tsx scripts/restore-church-attendance.ts <backup.json> [--apply]
 */

import "dotenv/config";
import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";

import { db } from "../db";
import { attendance, churches, members, services } from "../db/schema";

type ServiceRow = typeof services.$inferSelect;
type AttendanceRow = typeof attendance.$inferSelect;

function chunks<T>(items: T[], size = 500): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

// JSON turns timestamps into strings; convert them back for inserting
const reviveService = (s: ServiceRow): ServiceRow => ({
  ...s,
  createdAt: new Date(s.createdAt),
  updatedAt: new Date(s.updatedAt),
});
const reviveAttendance = (a: AttendanceRow): AttendanceRow => ({
  ...a,
  createdAt: new Date(a.createdAt),
  updatedAt: new Date(a.updatedAt),
});

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  const apply = args.includes("--apply");
  if (!file) {
    console.error("Usage: tsx scripts/restore-church-attendance.ts <backup.json> [--apply]");
    process.exit(1);
  }

  const backup = JSON.parse(readFileSync(file, "utf8"));
  if (backup.kind !== "church-attendance-backup" || backup.version !== 1) {
    console.error("That file isn't a church attendance backup");
    process.exit(1);
  }

  const churchId: string = backup.church.id;
  const church = await db.query.churches.findFirst({ where: eq(churches.id, churchId) });
  if (!church) {
    console.error(`The backup's church (${backup.church.name}, ${churchId}) no longer exists`);
    process.exit(1);
  }

  const backupServices: ServiceRow[] = backup.services.map(reviveService);
  const backupAttendance: AttendanceRow[] = backup.attendance.map(reviveAttendance);
  const backupServiceIds = new Set(backupServices.map((s) => s.id));
  const backupAttendanceIds = new Set(backupAttendance.map((a) => a.id));

  // Current state
  const currentServices = await db.select({ id: services.id }).from(services).where(eq(services.churchId, churchId));
  const currentServiceIds = new Set(currentServices.map((s) => s.id));
  const currentAttendance: Array<{ id: string; serviceId: string }> = [];
  for (const batch of chunks(Array.from(currentServiceIds))) {
    currentAttendance.push(
      ...(await db.select({ id: attendance.id, serviceId: attendance.serviceId }).from(attendance).where(inArray(attendance.serviceId, batch))),
    );
  }
  const currentAttendanceIds = new Set(currentAttendance.map((a) => a.id));

  // Members that still exist, so restored attendance doesn't point at deleted members
  const existingMemberIds = new Set(
    (await db.select({ id: members.id }).from(members).where(eq(members.churchId, churchId))).map((m) => m.id),
  );

  const servicesToDelete = Array.from(currentServiceIds).filter((id) => !backupServiceIds.has(id));
  const servicesToDeleteSet = new Set(servicesToDelete);
  // Attendance on services being deleted goes with them (cascade); count it once
  const attendanceToDelete = currentAttendance
    .filter((a) => !backupAttendanceIds.has(a.id) && !servicesToDeleteSet.has(a.serviceId))
    .map((a) => a.id);
  const attendanceRemovedWithServices = currentAttendance.filter((a) => servicesToDeleteSet.has(a.serviceId)).length;

  const servicesToRestore = backupServices.filter((s) => !currentServiceIds.has(s.id));
  const attendanceMissing = backupAttendance.filter((a) => !currentAttendanceIds.has(a.id));
  const attendanceToRestore = attendanceMissing.filter((a) => existingMemberIds.has(a.memberId));
  const attendanceUnrestorable = attendanceMissing.length - attendanceToRestore.length;

  console.log(`Church: ${church.name} (${church.subdomain})`);
  console.log(`Backup taken: ${backup.createdAt} (${backup.counts.services} services, ${backup.counts.attendance} attendance records)`);
  console.log(`Now:          ${currentServiceIds.size} services, ${currentAttendanceIds.size} attendance records`);
  console.log("");
  console.log(`Remove ${servicesToDelete.length} services not in the backup (with their ${attendanceRemovedWithServices} attendance records)`);
  console.log(`Remove ${attendanceToDelete.length} other attendance records not in the backup`);
  console.log(`Put back ${servicesToRestore.length} services and ${attendanceToRestore.length} attendance records missing since the backup`);
  if (attendanceUnrestorable > 0) {
    console.log(`Can't put back ${attendanceUnrestorable} attendance records: their members were deleted`);
  }

  if (!apply) {
    console.log("\nPreview only. Run again with --apply to make these changes.");
    process.exit(0);
  }

  await db.transaction(async (tx) => {
    for (const batch of chunks(attendanceToDelete)) {
      await tx.delete(attendance).where(inArray(attendance.id, batch));
    }
    for (const batch of chunks(servicesToDelete)) {
      await tx.delete(services).where(inArray(services.id, batch));
    }
    for (const batch of chunks(servicesToRestore)) {
      await tx.insert(services).values(batch);
    }
    for (const batch of chunks(attendanceToRestore)) {
      await tx.insert(attendance).values(batch);
    }
  });

  console.log("\nRestored.");
  process.exit(0);
}

main().catch((error) => {
  console.error("Restore failed:", error);
  process.exit(1);
});
