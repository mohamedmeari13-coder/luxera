import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { StaffSignInForm } from "@/components/admin/AuthForms";
import { Notice } from "@/components/ui/Notice";
import { getStaffSession } from "@/lib/staff/session";

export const metadata: Metadata = { title: "Staff sign-in" };

export default async function StaffSignInPage({
  searchParams,
}: PageProps<"/admin/sign-in">) {
  if (await getStaffSession()) redirect("/admin");
  const query = await searchParams;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl">Sign in</h1>
      {query.expired && (
        <Notice tone="topaz">
          That sign-in waited too long or had too many wrong codes. Start again.
        </Notice>
      )}
      {query.welcome && (
        <Notice tone="emerald">
          Your invitation is accepted. Sign in, then set up your authenticator
          app.
        </Notice>
      )}
      <StaffSignInForm />
      <p className="text-sm text-taupe">
        Forgot your password? Ask the person who manages staff for a new
        invitation link.
      </p>
    </div>
  );
}
