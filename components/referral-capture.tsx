"use client";

import { useEffect } from "react";
import { REFERRAL_LINK_DAYS, REFERRAL_STORAGE_KEY, normaliseCode } from "@/lib/referral-rules";

/**
 * Remembers a `?ref=CODE` referral link for REFERRAL_LINK_DAYS days, so a
 * visitor who arrives through a link and books later still credits the
 * referrer. Stored in localStorage only — the server re-checks the code
 * (active? module on? not their own?) when the booking is submitted.
 */
export function ReferralCapture() {
  useEffect(() => {
    try {
      const code = normaliseCode(new URLSearchParams(window.location.search).get("ref"));
      if (code) {
        window.localStorage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify({ code, at: Date.now() }));
      }
    } catch {
      /* private mode / storage disabled — nothing to remember */
    }
  }, []);
  return null;
}

/** The remembered referral code, if one is still within its window. */
export function readStoredReferral(): string {
  try {
    const raw = window.localStorage.getItem(REFERRAL_STORAGE_KEY);
    if (!raw) return "";
    const { code, at } = JSON.parse(raw) as { code?: string; at?: number };
    if (!code || !at || Date.now() - at > REFERRAL_LINK_DAYS * 86_400_000) {
      window.localStorage.removeItem(REFERRAL_STORAGE_KEY);
      return "";
    }
    return normaliseCode(code);
  } catch {
    return "";
  }
}

/** Forget the remembered code (after a successful booking, or when cleared). */
export function clearStoredReferral(): void {
  try {
    window.localStorage.removeItem(REFERRAL_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
