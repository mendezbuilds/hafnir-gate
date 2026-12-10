"use client";

import { useEffect, useRef } from "react";

/**
 * Consumes a pending `hafnir_ref` signup cookie once via the `/api/referrals/attribute`
 * Route Handler, which performs server-side validation and clears the cookie.
 */
export function ReferralCookieConsumer() {
  const consumedRef = useRef(false);

  useEffect(() => {
    if (consumedRef.current) return;
    consumedRef.current = true;

    void fetch("/api/referrals/attribute", {
      method: "POST",
      credentials: "same-origin",
    }).catch(() => {
      // Best-effort consumption; server clears cookie on any handled response.
    });
  }, []);

  return null;
}
