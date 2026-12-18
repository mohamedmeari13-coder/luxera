"use client";

import { useEffect } from "react";
import { keepOrderAccess } from "@/app/actions/order-access";
import { URL_CLEAN_EVENT } from "@/components/analytics/track";

/** Moves the order link's key into a cookie, then takes it out of the address bar. */
export function OrderAccessKeeper({ number }: { number: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    const token = url.searchParams.get("k");
    if (!token) return;
    let cancelled = false;
    keepOrderAccess(number, token).then((kept) => {
      if (cancelled || !kept) return;
      url.searchParams.delete("k");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
      window.dispatchEvent(new Event(URL_CLEAN_EVENT));
    });
    return () => {
      cancelled = true;
    };
  }, [number]);
  return null;
}
