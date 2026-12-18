"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Asks the server again every few seconds, a limited number of times, while a payment is unconfirmed. */
export function AutoRefresh({
  everySeconds = 3,
  times = 20,
}: {
  everySeconds?: number;
  times?: number;
}) {
  const router = useRouter();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (count >= times) return;
    const timer = window.setTimeout(() => {
      router.refresh();
      setCount((value) => value + 1);
    }, everySeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [count, everySeconds, router, times]);
  return null;
}
