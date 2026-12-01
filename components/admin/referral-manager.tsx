"use client";

import * as React from "react";
import { toast } from "sonner";
import { Ban, Copy, History, Loader2, Pencil, RotateCcw, Search, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { describeReward, normaliseCode, validateCode, validateReward, type RewardType } from "@/lib/referral-rules";

interface Referrer {
  id: number;
  customerId: number;
  code: string;
  rewardType: RewardType;
  rewardValue: number;
  isActive: boolean;
  fullName: string;
  email: string;
  paidReferrals: number;
  pendingEarnings: number;
  earned: number;
  balance: number;
}

interface Overview {
  enabled: boolean;
  canEdit: boolean;
  linkBase: string;
  referrers: Referrer[];
}

interface CustomerHit {
  id: number;
  fullName: string;
  email: string;
  isReferrer: boolean;
  suggestedCode: string;
}

interface LedgerRow {
  id: number;
  kind: string;
  amount: number;
  status: string;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  bookingRef: string | null;
  bookingName: string | null;
}

export interface Draft {
  customerId: number;
  name: string;
  code: string;
  rewardType: RewardType;
  rewardValue: string;
  isActive: boolean;
}

const naira = (n: number) => `${n < 0 ? "−" : ""}₦${Math.abs(Math.round(n)).toLocaleString("en-NG")}`;

export async function postReferralAction(body: Record<string, unknown>) {
  const res = await fetch("/api/admin/referrals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

export function ReferralManager() {
  const [data, setData] = React.useState<Overview | null>(null);
  const [loadError, setLoadError] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [historyFor, setHistoryFor] = React.useState<Referrer | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/admin/referrals");
      if (!res.ok) throw new Error();
      setData(await res.json());
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const run = async (body: Record<string, unknown>, success: string) => {
    setBusy(true);
    try {
      await postReferralAction(body);
      toast.success(success);
      await load();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <p className="text-sm text-destructive">Couldn&apos;t load referrals. Refresh to try again.</p>;
  if (!data) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  const canEdit = data.canEdit;

  return (
    <div className="max-w-6xl space-y-6">
      {/* ── Module switch ─────────────────────────────────────────────── */}
      <div className="flex flex-col gap-4 rounded-xl border border-border/60 bg-card p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Referral programme</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {data.enabled
              ? "On. Active referrers' codes and links work, and paid bookings made with them earn rewards."
              : "Off. Codes and links are ignored and no new rewards are earned. Customers can still spend wallet balances they already have."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Label htmlFor="referral-module" className="text-sm">
            {data.enabled ? "Enabled" : "Disabled"}
          </Label>
          <Switch
            id="referral-module"
            checked={data.enabled}
            disabled={!canEdit || busy}
            onCheckedChange={(v) =>
              run({ action: "set_module", enabled: v }, v ? "Referral programme switched on" : "Referral programme switched off")
            }
          />
        </div>
      </div>

      {!canEdit && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          View only — only the owner can change referrers, rewards and wallets.
        </p>
      )}

      {canEdit && <AddReferrer onPick={setDraft} />}

      {/* ── Referrers ─────────────────────────────────────────────────── */}
      <div className="overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm">
        <div className="border-b border-border/60 px-6 py-4">
          <h2 className="text-sm font-semibold text-foreground">Referrers ({data.referrers.length})</h2>
        </div>
        {data.referrers.length === 0 ? (
          <p className="px-6 py-8 text-sm text-muted-foreground">
            No referrers yet. Search for a customer above to give them a referral code.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Referrer</th>
                  <th className="px-4 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Reward</th>
                  <th className="px-4 py-3 text-right font-medium">Paid referrals</th>
                  <th className="px-4 py-3 text-right font-medium">Pending</th>
                  <th className="px-4 py-3 text-right font-medium">Wallet</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.referrers.map((r) => (
                  <tr key={r.id} className={r.isActive ? "" : "bg-muted/30 text-muted-foreground"}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{r.fullName}</p>
                      <p className="text-xs text-muted-foreground">{r.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <span className="font-mono font-semibold tracking-wider">{r.code}</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="Copy referral link"
                          onClick={() => {
                            navigator.clipboard.writeText(data.linkBase + encodeURIComponent(r.code));
                            toast.success("Referral link copied");
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">{describeReward(r.rewardType, r.rewardValue)}</td>
                    <td className="px-4 py-3 text-right">{r.paidReferrals}</td>
                    <td className="px-4 py-3 text-right">{naira(r.pendingEarnings)}</td>
                    <td className="px-4 py-3 text-right font-medium text-foreground">{naira(r.balance)}</td>
                    <td className="px-4 py-3">
                      {r.isActive ? (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                          Active
                        </span>
                      ) : (
                        <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
                          Revoked
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" className="gap-1" onClick={() => setHistoryFor(r)}>
                          <History className="h-3.5 w-3.5" /> History
                        </Button>
                        {canEdit && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="gap-1"
                              onClick={() =>
                                setDraft({
                                  customerId: r.customerId,
                                  name: r.fullName,
                                  code: r.code,
                                  rewardType: r.rewardType,
                                  rewardValue: String(r.rewardValue),
                                  isActive: r.isActive,
                                })
                              }
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </Button>
                            {r.isActive ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="gap-1 text-red-700 hover:bg-red-50 hover:text-red-800"
                                disabled={busy}
                                onClick={() => {
                                  if (
                                    confirm(
                                      `Revoke ${r.fullName}'s code ${r.code}? Their code and link stop working immediately, and unpaid bookings made with it will not earn.`
                                    )
                                  ) {
                                    void run({ action: "set_active", id: r.id, isActive: false }, `${r.code} revoked`);
                                  }
                                }}
                              >
                                <Ban className="h-3.5 w-3.5" /> Revoke
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="gap-1"
                                disabled={busy}
                                onClick={() => run({ action: "set_active", id: r.id, isActive: true }, `${r.code} restored`)}
                              >
                                <RotateCcw className="h-3.5 w-3.5" /> Restore
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ReferrerDialog
        draft={draft}
        busy={busy}
        onClose={() => setDraft(null)}
        onSave={async (d) => {
          const ok = await run(
            {
              action: "save_referrer",
              customerId: d.customerId,
              code: d.code,
              rewardType: d.rewardType,
              rewardValue: Number(d.rewardValue),
              isActive: d.isActive,
            },
            `Saved ${d.name}'s referral code`
          );
          if (ok) setDraft(null);
        }}
      />

      <HistoryDialog
        referrer={historyFor}
        canEdit={canEdit}
        onClose={() => setHistoryFor(null)}
        onChanged={load}
      />
    </div>
  );
}

// ── Search & pick a customer ─────────────────────────────────────────────────

function AddReferrer({ onPick }: { onPick: (d: Draft) => void }) {
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<CustomerHit[] | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (q.trim().length < 2) {
      setHits(null);
      return;
    }
    setLoading(true);
    const t = setTimeout(() => {
      fetch(`/api/admin/referrals?search=${encodeURIComponent(q.trim())}`)
        .then((r) => r.json())
        .then((d) => setHits(d.customers ?? []))
        .catch(() => setHits([]))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="rounded-xl border border-border/60 bg-card p-6 shadow-sm">
      <h2 className="text-sm font-semibold text-foreground">Add a referrer</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Referrers need a customer account — that is where their wallet lives. Search by name or email.
      </p>
      <div className="relative mt-4 max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. Adaeze or adaeze@company.com"
          className="bg-muted/30 pl-9"
        />
        {loading && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
      </div>
      {hits && (
        <ul className="mt-3 max-w-2xl divide-y divide-border/60 rounded-lg border border-border/60">
          {hits.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">No customers found.</li>}
          {hits.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{c.fullName}</p>
                <p className="truncate text-xs text-muted-foreground">{c.email}</p>
              </div>
              {c.isReferrer ? (
                <span className="text-xs text-muted-foreground">Already a referrer</span>
              ) : (
                <Button
                  size="sm"
                  className="gap-1.5 bg-gold text-royal-deep hover:bg-gold/90"
                  onClick={() => {
                    onPick({
                      customerId: c.id,
                      name: c.fullName,
                      code: c.suggestedCode,
                      rewardType: "percent",
                      rewardValue: "5",
                      isActive: true,
                    });
                    setQ("");
                  }}
                >
                  <UserPlus className="h-3.5 w-3.5" /> Make referrer
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Create / edit a referrer's code and reward ───────────────────────────────

export function ReferrerDialog({
  draft,
  busy,
  onClose,
  onSave,
}: {
  draft: Draft | null;
  busy: boolean;
  onClose: () => void;
  onSave: (d: Draft) => void;
}) {
  const [d, setD] = React.useState<Draft | null>(draft);
  React.useEffect(() => setD(draft), [draft]);

  const codeErr = d ? validateCode(normaliseCode(d.code)) : null;
  const rewardErr = d ? validateReward(d.rewardType, d.rewardValue) : null;

  return (
    <Dialog open={Boolean(draft)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Referral code — {d?.name}</DialogTitle>
          <DialogDescription>
            Changing the code stops the old code and link working straight away.
          </DialogDescription>
        </DialogHeader>
        {d && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!codeErr && !rewardErr) onSave({ ...d, code: normaliseCode(d.code) });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="rc-code">Code</Label>
              <Input
                id="rc-code"
                value={d.code}
                onChange={(e) => setD({ ...d, code: e.target.value.toUpperCase() })}
                className="font-mono uppercase tracking-wider"
              />
              {codeErr && <p className="text-xs text-destructive">{codeErr}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Reward</Label>
              <div className="flex gap-2">
                <Select
                  value={d.rewardType}
                  onValueChange={(v) => setD({ ...d, rewardType: v as RewardType })}
                >
                  <SelectTrigger className="flex-1" aria-label="Reward type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percent">% of booking (before VAT)</SelectItem>
                    <SelectItem value="fixed">Fixed ₦ per booking</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  min={0}
                  step={d.rewardType === "percent" ? "0.5" : "500"}
                  value={d.rewardValue}
                  onChange={(e) => setD({ ...d, rewardValue: e.target.value })}
                  className="w-32"
                />
              </div>
              {rewardErr ? (
                <p className="text-xs text-destructive">{rewardErr}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Earns {describeReward(d.rewardType, d.rewardValue)}, once paid. Spendable after the event.
                </p>
              )}
            </div>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={d.isActive} onCheckedChange={(v) => setD({ ...d, isActive: v })} />
              {d.isActive ? "Active — code and link work" : "Revoked — code and link are ignored"}
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || Boolean(codeErr || rewardErr)} className="bg-gold text-royal-deep hover:bg-gold/90">
                {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Save
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Wallet history + manual adjustment ───────────────────────────────────────

const KIND: Record<string, string> = {
  referral_earning: "Referral reward",
  booking_debit: "Spent on booking",
  admin_adjustment: "Admin adjustment",
};

export function HistoryDialog({
  referrer,
  canEdit,
  onClose,
  onChanged,
}: {
  /** Any customer — referrer or not; only the id and name are needed. */
  referrer: { customerId: number; fullName: string } | null;
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [rows, setRows] = React.useState<LedgerRow[] | null>(null);
  const [summary, setSummary] = React.useState({ balance: 0, pending: 0 });
  const [amount, setAmount] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!referrer) return;
    setRows(null);
    const res = await fetch(`/api/admin/referrals?ledger=${referrer.customerId}`);
    const d = await res.json();
    setRows(d.transactions ?? []);
    setSummary({ balance: d.balance ?? 0, pending: d.pending ?? 0 });
  }, [referrer]);

  React.useEffect(() => {
    void load();
    setAmount("");
    setReason("");
  }, [load]);

  const act = async (body: Record<string, unknown>, msg: string) => {
    setSaving(true);
    try {
      await postReferralAction(body);
      toast.success(msg);
      await load();
      onChanged();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(referrer)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Wallet — {referrer?.fullName}</DialogTitle>
          <DialogDescription>
            Balance <strong>{naira(summary.balance)}</strong> · pending rewards <strong>{naira(summary.pending)}</strong>
          </DialogDescription>
        </DialogHeader>

        {canEdit && referrer && (
          <form
            className="grid gap-2 rounded-lg border border-border/60 bg-muted/30 p-3 sm:grid-cols-[130px_1fr_auto]"
            onSubmit={async (e) => {
              e.preventDefault();
              const n = Math.round(Number(amount));
              if (!n) return toast.error("Enter an amount (negative to deduct).");
              const ok = await act(
                { action: "adjust_wallet", customerId: referrer.customerId, amount: n, reason },
                n > 0 ? `Credited ${naira(n)}` : `Deducted ${naira(-n)}`
              );
              if (ok) {
                setAmount("");
                setReason("");
              }
            }}
          >
            <Input type="number" step="1" placeholder="± amount ₦" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input placeholder="Reason (e.g. refund for cancelled booking CA-…)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button type="submit" disabled={saving} className="h-12">
              Adjust
            </Button>
          </form>
        )}

        {!rows ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : rows.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No wallet activity yet.</p>
        ) : (
          <ul className="divide-y divide-border/60 text-sm">
            {rows.map((t) => (
              <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium">
                    {KIND[t.kind] ?? t.kind}
                    <span
                      className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                        t.status === "pending"
                          ? "bg-amber-100 text-amber-800"
                          : t.status === "void"
                            ? "bg-gray-100 text-gray-600"
                            : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {t.status === "available" ? "counted" : t.status}
                    </span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {t.description}
                    {t.bookingName && t.kind === "referral_earning" ? ` · booked by ${t.bookingName}` : ""}
                    {t.createdBy ? ` · by ${t.createdBy}` : ""}
                  </p>
                  <p className="text-[11px] text-muted-foreground/80">{new Date(t.createdAt).toLocaleString("en-GB")}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={t.status === "void" ? "text-muted-foreground line-through" : "font-semibold"}>
                    {naira(t.amount)}
                  </span>
                  {canEdit && t.kind === "referral_earning" && t.status === "pending" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-red-700"
                      disabled={saving}
                      onClick={() => {
                        if (confirm("Cancel this pending reward? It will never be paid into the wallet.")) {
                          void act({ action: "void_transaction", id: t.id }, "Reward cancelled");
                        }
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
