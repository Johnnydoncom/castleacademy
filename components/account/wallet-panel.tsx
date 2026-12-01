"use client";

import * as React from "react";
import { toast } from "sonner";
import { Copy, Gift, Hourglass, Loader2, Share2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";

interface WalletTx {
  id: number;
  kind: string;
  amount: number;
  status: string;
  description: string | null;
  createdAt: string;
  bookingRef: string | null;
  eventDate: string | null;
}

interface WalletData {
  balance: number;
  pending: number;
  referral: { code: string; link: string; rewardLabel: string } | null;
  stats: { paidReferrals: number; totalEarned: number } | null;
  transactions: WalletTx[];
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-NG")}`;
const fmtDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";

const KIND_LABEL: Record<string, string> = {
  referral_earning: "Referral reward",
  booking_debit: "Used on a booking",
  admin_adjustment: "Adjustment",
};

function statusLabel(t: WalletTx): { text: string; cls: string } | null {
  if (t.status === "pending") return { text: "Pending — available after the event", cls: "bg-amber-50 text-amber-800 border-amber-200" };
  if (t.status === "void") {
    return t.kind === "booking_debit"
      ? { text: "Returned — booking not paid", cls: "bg-gray-50 text-gray-600 border-gray-200" }
      : { text: "Cancelled", cls: "bg-gray-50 text-gray-600 border-gray-200" };
  }
  return null;
}

export function WalletPanel() {
  const [data, setData] = React.useState<WalletData | null>(null);
  const [error, setError] = React.useState(false);

  React.useEffect(() => {
    fetch("/api/customer/wallet")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setError(true));
  }, []);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Couldn't copy — please select and copy it manually.");
    }
  };

  const share = async (link: string) => {
    const text = "Book Castle Academy's training room in Ikeja with my referral link:";
    if (navigator.share) {
      try {
        await navigator.share({ title: "Castle Academy", text, url: link });
        return;
      } catch {
        /* dismissed — fall back to copy */
      }
    }
    copy(link, "Link");
  };

  if (error) {
    return <p className="text-sm text-destructive">We couldn&apos;t load your wallet. Please refresh to try again.</p>;
  }
  if (!data) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your wallet…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl text-ink">Wallet &amp; Referrals</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your wallet balance is taken off your next booking automatically when you choose to use it at checkout.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-border bg-cream p-5">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Wallet className="h-4 w-4 text-gold" /> Available balance
          </p>
          <p className="mt-2 font-display text-3xl text-ink">{naira(data.balance)}</p>
          <p className="mt-1 text-xs text-muted-foreground">Ready to use on your next booking.</p>
        </div>
        <div className="rounded-2xl border border-border bg-cream p-5">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Hourglass className="h-4 w-4 text-gold" /> Pending rewards
          </p>
          <p className="mt-2 font-display text-3xl text-ink">{naira(data.pending)}</p>
          <p className="mt-1 text-xs text-muted-foreground">Become available once the referred event has taken place.</p>
        </div>
      </div>

      {data.referral && (
        <div className="rounded-2xl border border-gold/40 bg-white p-5 sm:p-6">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Gift className="h-4 w-4 text-gold" /> Your referral link
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Share your link or code. You earn <strong className="text-foreground">{data.referral.rewardLabel}</strong>{" "}
            made with it, once it&apos;s paid.
          </p>

          <div className="mt-4 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="flex-1 truncate rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-sm">
                {data.referral.link}
              </code>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => copy(data.referral!.link, "Link")}>
                  <Copy className="h-3.5 w-3.5" /> Copy link
                </Button>
                <Button size="sm" className="gap-1.5 bg-gold text-royal-deep hover:bg-gold-soft" onClick={() => share(data.referral!.link)}>
                  <Share2 className="h-3.5 w-3.5" /> Share
                </Button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs uppercase tracking-wider text-muted-foreground">Code</span>
              <span className="font-mono text-lg font-bold tracking-widest text-ink">{data.referral.code}</span>
              <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => copy(data.referral!.code, "Code")}>
                <Copy className="h-3.5 w-3.5" /> Copy
              </Button>
            </div>
          </div>

          {data.stats && (
            <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
              {data.stats.paidReferrals} paid booking{data.stats.paidReferrals === 1 ? "" : "s"} referred ·{" "}
              {naira(data.stats.totalEarned)} earned in total
            </p>
          )}
        </div>
      )}

      <div className="rounded-2xl border border-border bg-white">
        <p className="border-b border-border px-5 py-3 text-sm font-semibold text-ink">History</p>
        {data.transactions.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">No wallet activity yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.transactions.map((t) => {
              const badge = statusLabel(t);
              return (
                <li key={t.id} className="flex items-start justify-between gap-4 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{KIND_LABEL[t.kind] ?? t.kind}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t.description}
                      {t.kind === "referral_earning" && t.eventDate ? ` · event ${fmtDate(t.eventDate)}` : ""}
                    </p>
                    <p className="text-[11px] text-muted-foreground/80">{fmtDate(t.createdAt)}</p>
                    {badge && (
                      <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                        {badge.text}
                      </span>
                    )}
                  </div>
                  <span
                    className={`shrink-0 text-sm font-semibold ${
                      t.status === "void" ? "text-muted-foreground line-through" : t.amount >= 0 ? "text-emerald-700" : "text-foreground"
                    }`}
                  >
                    {t.amount >= 0 ? "+" : "−"}
                    {naira(Math.abs(t.amount))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
