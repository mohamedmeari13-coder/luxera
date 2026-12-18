import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { payments } from "@/db/schema";
import { isLocale } from "@/i18n/config";
import { env } from "@/lib/env";
import { isProviderCode, refreshPayment } from "@/lib/payments/core";
import { tranzilaFields } from "@/lib/payments/providers/tranzila";
import { onOrderPaid, resolver } from "@/lib/payments/service";
import { sha256 } from "@/lib/security/tokens";

/*
 * The customer's way back from a payment page that posts its result (Tranzila). The posted fields
 * prove nothing: they only say which transaction to ask the provider about, server to server, before
 * the customer lands on the return page. Only payments whose secret callback key matches are looked at.
 */

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handle(
  request: Request,
  { params }: RouteContext<"/api/payments/[provider]/return">,
) {
  const { provider } = await params;
  const url = new URL(request.url);
  const rawBody =
    request.method === "POST" ? (await request.text()).slice(0, 64 * 1024) : "";
  const fields = tranzilaFields(rawBody, url.searchParams);
  const paymentId = url.searchParams.get("p") ?? "";
  const key = url.searchParams.get("k") ?? "";
  const lang = url.searchParams.get("l") ?? "";
  const locale = isLocale(lang) ? lang : "en";
  const token = url.searchParams.get("t") ?? "";
  const result = url.searchParams.get("result");
  if (!isProviderCode(provider) || !UUID.test(paymentId))
    return Response.redirect(`${env().APP_URL}/${locale}/bag`, 303);

  const db = await getDb();
  const [payment] = await db
    .select({ id: payments.id, callbackKeyHash: payments.callbackKeyHash })
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.provider, provider)));
  if (payment?.callbackKeyHash && sha256(key) === payment.callbackKeyHash) {
    const index = fields.get("index") ?? "";
    try {
      await refreshPayment(db, payment.id, resolver, {
        hint: /^\d{1,12}$/.test(index) ? { index } : undefined,
        onPaid: onOrderPaid(db),
      });
    } catch (error) {
      console.error(`[payments] ${provider} return check failed`, error);
    }
  }
  const back = new URL(
    `${env().APP_URL}/${locale}/checkout/return/${paymentId}`,
  );
  if (token) back.searchParams.set("k", token);
  if (result === "fail" || result === "cancel")
    back.searchParams.set("result", result);
  return Response.redirect(back.toString(), 303);
}

export const GET = handle;
export const POST = handle;
