import type { Instrumentation } from "next";

/*
 * Every server error (a page, a form or an API address failing) is also saved to the database and
 * listed on the panel's Security page; staff who can see that page get one email a day about them
 * (lib/monitoring/staff-alerts). The host's log keeps the full error either way.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  // The check wraps the imports, so code for other runtimes leaves the database out entirely.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const [{ getDb }, { recordServerError }] = await Promise.all([
      import("@/db"),
      import("@/lib/monitoring/errors"),
    ]);
    await recordServerError(await getDb(), error, request, context);
  } catch {
    // Recording must never add a second failure.
  }
};
