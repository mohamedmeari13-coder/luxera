import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SecondStepForm } from "@/components/admin/AuthForms";
import { QrCode } from "@/components/admin/QrCode";
import { getDb } from "@/db";
import { secondStepState } from "@/lib/staff/core";
import { stepToken } from "@/lib/staff/session";
import { getBrandName } from "@/lib/store-settings";

export const metadata: Metadata = { title: "Authenticator code" };

export default async function SecondStepPage() {
  const token = await stepToken();
  const state = token
    ? await secondStepState(await getDb(), token, await getBrandName())
    : null;
  if (!state) redirect("/admin/sign-in?expired=1");

  if (state.enrolled)
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl">Authenticator code</h1>
          <p className="text-taupe">
            Signing in as <span className="text-onyx">{state.email}</span>. Open
            your authenticator app and enter the code it shows for this store.
          </p>
        </div>
        <SecondStepForm enrolling={false} />
      </div>
    );

  const grouped = state.secret.match(/.{1,4}/g)!.join(" ");
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl">Set up your authenticator app</h1>
        <p className="text-taupe">
          Every staff sign-in needs a code from an app on your phone, so a
          stolen password alone cannot open the admin panel. Any authenticator
          app works: Google Authenticator, Microsoft Authenticator, 1Password
          and others.
        </p>
      </div>
      <ol className="flex flex-col gap-6">
        <li className="flex flex-col gap-3">
          <h2 className="font-sans text-base font-medium">
            1. Add this store to the app
          </h2>
          <p className="text-[0.9375rem] text-taupe">
            In the app, choose to add an account and scan this code.
          </p>
          <QrCode text={state.uri} label="QR code for your authenticator app" />
          <details className="text-[0.9375rem]">
            <summary className="cursor-pointer text-taupe underline decoration-line underline-offset-4">
              Cannot scan? Type the key instead
            </summary>
            <p className="mt-2 flex flex-col gap-1">
              <span className="text-taupe">Key (time-based, 6 digits):</span>
              <span className="select-all break-all text-base tracking-[0.08em] tabular-nums">
                {grouped}
              </span>
            </p>
          </details>
        </li>
        <li className="flex flex-col gap-3">
          <h2 className="font-sans text-base font-medium">
            2. Enter the code it shows
          </h2>
          <SecondStepForm enrolling />
        </li>
      </ol>
    </div>
  );
}
