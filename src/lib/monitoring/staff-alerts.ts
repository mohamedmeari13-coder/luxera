import "server-only";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";
import { securityAlerts } from "@/lib/admin/security";
import { enqueue } from "@/lib/messages/outbox";

/*
 * Emails the red alerts of the Security page (server problems, passwords being tried, many failed
 * card payments) to the staff who can see that page: each alert at most once a day per person.
 * Run by the background jobs, before the outbox is sent. Amber alerts stay on the page only.
 */

export async function staffToAlert(db: Database) {
  return db
    .selectDistinct({ userId: s.users.id, email: s.users.email })
    .from(s.adminUsers)
    .innerJoin(s.users, eq(s.users.id, s.adminUsers.userId))
    .innerJoin(
      s.adminUserRoles,
      eq(s.adminUserRoles.userId, s.adminUsers.userId),
    )
    .innerJoin(
      s.rolePermissions,
      eq(s.rolePermissions.roleId, s.adminUserRoles.roleId),
    )
    .where(
      and(
        eq(s.adminUsers.isActive, true),
        eq(s.users.status, "active"),
        eq(s.rolePermissions.permissionCode, "security.view"),
      ),
    );
}

/** Queues today's new alert emails; returns how many were queued. */
export async function alertStaff(
  db: Database,
  emailWorks: boolean,
  now = new Date(),
): Promise<number> {
  if (!emailWorks) return 0;
  const red = (await securityAlerts(db, now)).filter(
    (alert) => alert.tone === "garnet",
  );
  if (red.length === 0) return 0;
  const staff = await staffToAlert(db);
  const day = now.toISOString().slice(0, 10);
  let queued = 0;
  for (const alert of red)
    for (const person of staff) {
      const id = await enqueue(db, {
        template: "staffAlert",
        channel: "email",
        recipient: person.email,
        locale: "en",
        userId: person.userId,
        refs: { alertText: alert.text },
        dedupeKey: `alert:${alert.key}:${day}:${person.userId}`,
      });
      if (id) queued += 1;
    }
  return queued;
}
