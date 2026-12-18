import type { Metadata } from "next";
import Link from "next/link";
import { InviteForm } from "@/components/admin/AuthForms";
import { getDb } from "@/db";
import { inviteDetails } from "@/lib/staff/core";

export const metadata: Metadata = { title: "Staff invitation" };

export default async function InvitePage({
  params,
}: PageProps<"/admin/invite/[token]">) {
  const { token } = await params;
  const invite = await inviteDetails(await getDb(), token);
  if (!invite)
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-3xl">This link no longer works</h1>
        <p className="text-taupe">
          Invitation links work once and for 72 hours. Ask the person who
          invited you for a new one.
        </p>
        <Link
          href="/admin/sign-in"
          className="w-fit underline decoration-line underline-offset-4"
        >
          Go to staff sign-in
        </Link>
      </div>
    );
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl">Welcome, {invite.displayName}</h1>
        <p className="text-taupe">
          {invite.needsPassword
            ? `Choose the password for ${invite.email}. Next you will set up an authenticator app on your phone.`
            : `${invite.email} already has an account with this store. Accept the invitation, then sign in with that account's password and set up an authenticator app.`}
        </p>
      </div>
      <InviteForm token={token} needsPassword={invite.needsPassword} />
    </div>
  );
}
