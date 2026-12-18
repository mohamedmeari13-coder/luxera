/*
 * Staff accounts, from the command line. Mainly for the first owner, before anyone can sign in to
 * the admin panel; after that, the Staff page does all of this.
 *   npm run staff                                         who is on the staff
 *   npm run staff -- add owner@shop.com --name "Owner" --role owner
 *                                                         adds someone and prints their invitation link
 *   npm run staff -- link owner@shop.com                  a new invitation link (the old one stops working)
 *   npm run staff -- reset-app owner@shop.com             lost phone: set up the authenticator app again
 *   npm run staff -- disable someone@shop.com | enable someone@shop.com
 * Roles: owner, manager, catalog, fulfilment, support, content, finance.
 * The link is printed here and nowhere else: send it to the person yourself. It works once, for 72 hours.
 * Stop the dev server first when using the local database.
 */
import { eq } from "drizzle-orm";
import "./load-env";
import {
  type Database,
  connectFromEnv,
  migrateIfLocal,
} from "../src/db/connect";
import * as s from "../src/db/schema";
import { seedReferenceData } from "../src/db/seed/reference";
import { auditSystem } from "../src/lib/audit";
import { issueLinkToken } from "../src/lib/auth/core";
import { env } from "../src/lib/env";
import {
  INVITE_HOURS,
  StaffRefused,
  endStaffSessions,
  inviteStaff,
  listStaff,
} from "../src/lib/staff/core";

function options(args: string[]) {
  const named: Record<string, string> = {};
  const plain: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith("--")) {
      named[arg.slice(2)] = args[i + 1] ?? "";
      i++;
    } else plain.push(arg);
  }
  return { named, plain };
}

async function staffId(db: Database, email: string): Promise<string> {
  const [row] = await db
    .select({ id: s.adminUsers.userId })
    .from(s.adminUsers)
    .innerJoin(s.users, eq(s.users.id, s.adminUsers.userId))
    .where(eq(s.users.email, email.trim().toLowerCase()));
  if (!row) throw new StaffRefused(`${email} is not on the staff.`);
  return row.id;
}

const inviteUrl = (token: string) => `${env().APP_URL}/admin/invite/${token}`;

async function main() {
  const { named, plain } = options(process.argv.slice(2));
  const [command = "list", email] = plain;
  const connection = connectFromEnv();
  try {
    await migrateIfLocal(connection);
    await seedReferenceData(connection.db);
    const db = connection.db;
    switch (command) {
      case "list": {
        const people = await listStaff(db);
        if (people.length === 0)
          console.log(
            'No staff yet. Add the owner: npm run staff -- add you@shop.com --name "Your name" --role owner',
          );
        for (const person of people)
          console.log(
            `${person.email}  ${person.displayName}  [${person.roles.map((r) => r.name).join(", ")}]  ${person.isActive ? "active" : "switched off"}  ${person.authenticator ? "app set up" : "app not set up yet"}`,
          );
        break;
      }
      case "add": {
        if (!email) throw new StaffRefused("Give the person's email.");
        const code = named.role ?? "owner";
        const [role] = await db
          .select({ id: s.roles.id })
          .from(s.roles)
          .where(eq(s.roles.code, code));
        if (!role) throw new StaffRefused(`There is no role called ${code}.`);
        const { userId, token } = await inviteStaff(db, {
          email,
          displayName: named.name ?? email.split("@")[0]!,
          roleIds: [role.id],
          actorUserId: null,
        });
        await auditSystem(db, {
          action: "staff.invited",
          entityType: "user",
          entityId: userId,
          details: { by: "staff script", role: code },
        });
        console.log(
          `Added ${email} as ${code}. Invitation link (works once, for ${INVITE_HOURS} hours):\n${inviteUrl(token)}`,
        );
        break;
      }
      case "link": {
        const userId = await staffId(db, email ?? "");
        const token = await issueLinkToken(
          db,
          "staff_invite",
          userId,
          INVITE_HOURS * 60,
        );
        await auditSystem(db, {
          action: "staff.invite_reissued",
          entityType: "user",
          entityId: userId,
          details: { by: "staff script" },
        });
        console.log(
          `New invitation link for ${email} (the old one no longer works):\n${inviteUrl(token)}`,
        );
        break;
      }
      case "reset-app": {
        const userId = await staffId(db, email ?? "");
        await db.delete(s.twoFactors).where(eq(s.twoFactors.userId, userId));
        await db
          .update(s.users)
          .set({ twoFactorEnabled: false })
          .where(eq(s.users.id, userId));
        await endStaffSessions(db, userId);
        await auditSystem(db, {
          action: "staff.authenticator_reset",
          entityType: "user",
          entityId: userId,
          details: { by: "staff script" },
        });
        console.log(
          `${email} sets up the authenticator app again at the next sign-in.`,
        );
        break;
      }
      case "disable":
      case "enable": {
        const userId = await staffId(db, email ?? "");
        await db
          .update(s.adminUsers)
          .set({ isActive: command === "enable" })
          .where(eq(s.adminUsers.userId, userId));
        if (command === "disable") await endStaffSessions(db, userId);
        await auditSystem(db, {
          action:
            command === "enable" ? "staff.reactivated" : "staff.deactivated",
          entityType: "user",
          entityId: userId,
          details: { by: "staff script" },
        });
        console.log(
          `${email} is ${command === "enable" ? "active again" : "switched off and signed out"}.`,
        );
        break;
      }
      default:
        throw new StaffRefused(`Unknown command "${command}".`);
    }
  } catch (error) {
    if (error instanceof StaffRefused) {
      console.error(error.message);
      process.exitCode = 1;
    } else throw error;
  } finally {
    await connection.close();
  }
}

void main();
