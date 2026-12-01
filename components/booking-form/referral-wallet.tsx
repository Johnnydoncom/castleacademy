"use client";

import * as React from "react";
import { CheckCircle2, Gift, Wallet, XCircle } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { naira } from "@/lib/format-money";
import { normaliseCode, splitPayment } from "@/lib/referral-rules";

type CodeStatus = "idle" | "checking" | "valid" | "invalid" | "own";

/**
 * Referral code + wallet part-payment, on the last booking step.
 *
 * Both are optional and both fail safe: the referral field disappears entirely
 * while the module is off, and the wallet option only appears for a signed-in
 * customer with a positive balance. The server re-checks everything at submit,
 * so nothing shown here is trusted for money.
 */
export function ReferralWallet({
  signedIn,
  total,
  referralCode,
  onReferralCodeChange,
  useWallet,
  onUseWalletChange,
}: {
  signedIn: boolean;
  /** The quoted VAT-inclusive total, or null while it is unknown. */
  total: number | null;
  referralCode: string;
  onReferralCodeChange: (code: string) => void;
  useWallet: boolean;
  onUseWalletChange: (v: boolean) => void;
}) {
  const [moduleEnabled, setModuleEnabled] = React.useState(false);
  const [status, setStatus] = React.useState<CodeStatus>("idle");
  const [balance, setBalance] = React.useState(0);

  React.useEffect(() => {
    fetch("/api/referral/validate")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setModuleEnabled(Boolean(d?.enabled)))
      .catch(() => setModuleEnabled(false));
  }, []);

  // Wallet balance follows the session: sign in → fetch; sign out → forget.
  React.useEffect(() => {
    if (!signedIn) {
      setBalance(0);
      onUseWalletChange(false);
      return;
    }
    let cancelled = false;
    fetch("/api/customer/wallet")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        const b = Math.max(0, Number(d?.balance ?? 0));
        setBalance(b);
        // Default ON when there is money to use — it is the customer's money.
        if (b > 0) onUseWalletChange(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  // Debounced check of the typed / remembered code.
  React.useEffect(() => {
    const code = normaliseCode(referralCode);
    if (!moduleEnabled || code.length < 4) {
      setStatus("idle");
      return;
    }
    setStatus("checking");
    const t = setTimeout(() => {
      fetch(`/api/referral/validate?code=${encodeURIComponent(code)}`)
        .then((r) => r.json())
        .then((d) => setStatus(d.valid ? "valid" : d.reason === "own" ? "own" : "invalid"))
        .catch(() => setStatus("idle"));
    }, 400);
    return () => clearTimeout(t);
  }, [referralCode, moduleEnabled]);

  const split = total != null ? splitPayment(total, balance, useWallet) : null;

  if (!moduleEnabled && balance <= 0) return null;

  return (
    <div className="space-y-4 rounded-xl border border-border bg-muted/40 p-5">
      {moduleEnabled && (
        <div>
          <label htmlFor="referralCode" className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Gift className="h-4 w-4 text-gold" aria-hidden="true" />
            Referral code <span className="text-xs font-normal text-muted-foreground">optional</span>
          </label>
          <Input
            id="referralCode"
            value={referralCode}
            onChange={(e) => onReferralCodeChange(e.target.value.toUpperCase())}
            placeholder="e.g. ADAEZE7K2Q"
            autoComplete="off"
            spellCheck={false}
            className="mt-2 h-11 uppercase tracking-wider"
            aria-describedby="referralCode-status"
          />
          <p id="referralCode-status" className="mt-1.5 min-h-4 text-xs" aria-live="polite">
            {status === "checking" && <span className="text-muted-foreground">Checking code…</span>}
            {status === "valid" && (
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Referral code applied.
              </span>
            )}
            {status === "invalid" && (
              <span className="inline-flex items-center gap-1 text-destructive">
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> This code isn&apos;t active. You can still book without it.
              </span>
            )}
            {status === "own" && (
              <span className="inline-flex items-center gap-1 text-destructive">
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> You can&apos;t use your own referral code.
              </span>
            )}
          </p>
        </div>
      )}

      {signedIn && balance > 0 && (
        <div className={moduleEnabled ? "border-t border-border pt-4" : undefined}>
          <label htmlFor="useWallet" className="flex cursor-pointer items-start gap-3">
            <Checkbox
              id="useWallet"
              checked={useWallet}
              onCheckedChange={(v) => onUseWalletChange(v === true)}
              className="mt-0.5 border-border data-[state=checked]:border-gold data-[state=checked]:bg-gold data-[state=checked]:text-royal-deep"
            />
            <span className="text-sm leading-relaxed">
              <span className="flex items-center gap-2 font-medium text-foreground">
                <Wallet className="h-4 w-4 text-gold" aria-hidden="true" />
                Use my wallet balance ({naira(balance)})
              </span>
              {split && useWallet && split.walletApplied > 0 && (
                <span className="mt-1 block text-muted-foreground">
                  {naira(split.walletApplied)} from your wallet ·{" "}
                  {split.payable > 0 ? (
                    <>
                      you pay <strong className="text-foreground">{naira(split.payable)}</strong>
                    </>
                  ) : (
                    <strong className="text-emerald-700">nothing left to pay — confirmed instantly</strong>
                  )}
                </span>
              )}
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
