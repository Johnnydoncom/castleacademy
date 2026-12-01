"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Copy,
  Gift,
  History,
  Loader2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Search,
  UserPlus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { describeReward, suggestCode, type RewardType } from "@/lib/referral-rules";
import { HistoryDialog, ReferrerDialog, postReferralAction, type Draft } from "./referral-manager";

interface CustomerRow {
  id: number;
  fullName: string;
  email: string;
  phone: string | null;
  createdAt: string;
  bookingsCount: number;
  paidBookings: number;
  totalPaid: number;
  lastBooking: string | null;
  walletBalance: number;
  walletPending: number;
  referral: {
    id: number;
    code: string;
    isActive: boolean;
    rewardType: RewardType;
    rewardValue: number;
    referredPaid: number;
  } | null;
}

interface ListResponse {
  page: number;
  pageSize: number;
  total: number;
  canEdit: boolean;
  referralModuleEnabled: boolean;
  linkBase: string;
  totals: { customers: number; activeReferrers: number; walletTotal: number; pendingTotal: number };
  customers: CustomerRow[];
}

const naira = (n: number) => `${n < 0 ? "−" : ""}₦${Math.abs(Math.round(n)).toLocaleString("en-NG")}`;
const fmtDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";

const DEFAULT_FILTERS = {
  q: "",
  referral: "all",
  bookings: "all",
  wallet: "all",
  from: "",
  to: "",
  sort: "recent",
};

export function CustomersTable() {
  const [filters, setFilters] = React.useState(DEFAULT_FILTERS);
  const [search, setSearch] = React.useState(""); // debounced into filters.q
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  const [data, setData] = React.useState<ListResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [historyFor, setHistoryFor] = React.useState<{ customerId: number; fullName: string } | null>(null);

  React.useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() }));
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sort: filters.sort });
      if (filters.q) params.set("q", filters.q);
      if (filters.referral !== "all") params.set("referral", filters.referral);
      if (filters.bookings !== "all") params.set("bookings", filters.bookings);
      if (filters.wallet !== "all") params.set("wallet", filters.wallet);
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      const res = await fetch(`/api/admin/customers?${params}`);
      if (!res.ok) throw new Error();
      setData(await res.json());
    } catch {
      toast.error("Failed to load customers");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, filters]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const setFilter = (key: keyof typeof DEFAULT_FILTERS, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  const filtersActive =
    search.trim() !== "" ||
    (Object.keys(DEFAULT_FILTERS) as (keyof typeof DEFAULT_FILTERS)[]).some(
      (k) => k !== "q" && k !== "sort" && filters[k] !== DEFAULT_FILTERS[k]
    );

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

  const canEdit = data?.canEdit ?? false;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(total, page * pageSize);

  return (
    <div className="space-y-6">
      {/* ── Summary ──────────────────────────────────────────────────── */}
      {data && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: "Customer accounts", value: data.totals.customers.toLocaleString("en-NG") },
            { label: "Active referrers", value: data.totals.activeReferrers.toLocaleString("en-NG") },
            { label: "Wallet balances", value: naira(data.totals.walletTotal) },
            { label: "Pending rewards", value: naira(data.totals.pendingTotal) },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-border/60 bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{s.label}</p>
              <p className="mt-1 text-xl font-bold text-foreground">{s.value}</p>
            </div>
          ))}
        </div>
      )}

      {data && !data.referralModuleEnabled && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The referral programme is switched off (Referrals page). You can still set referrers up here; their codes start
          working when it is switched on.
        </p>
      )}

      {/* ── Filters ──────────────────────────────────────────────────── */}
      <div className="space-y-3 rounded-xl border border-border/60 bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1 lg:max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Name, email, phone or referral code…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border-border bg-muted/30 pl-9 focus-visible:ring-gold"
            />
          </div>
          <Select value={filters.referral} onValueChange={(v) => setFilter("referral", v)}>
            <SelectTrigger className="w-full border-border bg-muted/30 lg:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All customers</SelectItem>
              <SelectItem value="referrer">All referrers</SelectItem>
              <SelectItem value="active">Active referrers</SelectItem>
              <SelectItem value="revoked">Revoked referrers</SelectItem>
              <SelectItem value="none">Not referrers</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filters.bookings} onValueChange={(v) => setFilter("bookings", v)}>
            <SelectTrigger className="w-full border-border bg-muted/30 lg:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any bookings</SelectItem>
              <SelectItem value="with">Has booked</SelectItem>
              <SelectItem value="without">Never booked</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filters.wallet} onValueChange={(v) => setFilter("wallet", v)}>
            <SelectTrigger className="w-full border-border bg-muted/30 lg:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any wallet</SelectItem>
              <SelectItem value="positive">Has wallet funds</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Joined from
            <Input
              type="date"
              value={filters.from}
              onChange={(e) => setFilter("from", e.target.value)}
              className="h-9 w-40 border-border bg-muted/30"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            to
            <Input
              type="date"
              value={filters.to}
              onChange={(e) => setFilter("to", e.target.value)}
              className="h-9 w-40 border-border bg-muted/30"
            />
          </label>
          <div className="flex items-center gap-2 text-xs text-muted-foreground sm:ml-auto">
            Sort
            <Select value={filters.sort} onValueChange={(v) => setFilter("sort", v)}>
              <SelectTrigger className="h-9 w-44 border-border bg-muted/30">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="recent">Newest first</SelectItem>
                <SelectItem value="oldest">Oldest first</SelectItem>
                <SelectItem value="name">Name A–Z</SelectItem>
                <SelectItem value="bookings">Most bookings</SelectItem>
                <SelectItem value="spent">Highest spend</SelectItem>
                <SelectItem value="balance">Highest wallet</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {filtersActive && (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 text-muted-foreground"
              onClick={() => {
                setSearch("");
                setFilters(DEFAULT_FILTERS);
                setPage(1);
              }}
            >
              <X className="h-3.5 w-3.5" /> Clear filters
            </Button>
          )}
        </div>
      </div>

      {/* ── Table ────────────────────────────────────────────────────── */}
      <div className="relative overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm">
        {loading && data && (
          <div className="absolute inset-0 z-10 flex items-start justify-center bg-card/50 pt-16">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="font-semibold text-muted-foreground">Customer</TableHead>
                <TableHead className="font-semibold text-muted-foreground">Joined</TableHead>
                <TableHead className="text-right font-semibold text-muted-foreground">Bookings</TableHead>
                <TableHead className="text-right font-semibold text-muted-foreground">Total paid</TableHead>
                <TableHead className="text-right font-semibold text-muted-foreground">Wallet</TableHead>
                <TableHead className="font-semibold text-muted-foreground">Referral</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {!data && loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-12 text-center text-muted-foreground">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                  </TableCell>
                </TableRow>
              ) : data && data.customers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-12 text-center text-sm text-muted-foreground">
                    {filtersActive ? "No customers match these filters." : "No customer accounts yet."}
                  </TableCell>
                </TableRow>
              ) : (
                data?.customers.map((c) => (
                  <TableRow key={c.id} className="border-border">
                    <TableCell>
                      <p className="font-medium text-foreground">{c.fullName}</p>
                      <p className="text-xs text-muted-foreground">{c.email}</p>
                      {c.phone && <p className="text-xs text-muted-foreground">{c.phone}</p>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {fmtDate(c.createdAt)}
                    </TableCell>
                    <TableCell className="text-right text-sm">
                      <span className="font-medium text-foreground">{c.paidBookings}</span>
                      <span className="text-muted-foreground"> paid / {c.bookingsCount}</span>
                      {c.lastBooking && (
                        <p className="text-[11px] text-muted-foreground">last {fmtDate(c.lastBooking)}</p>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right text-sm font-medium">{naira(c.totalPaid)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right text-sm">
                      <span className="font-medium text-foreground">{naira(c.walletBalance)}</span>
                      {c.walletPending > 0 && (
                        <p className="text-[11px] text-amber-700">+{naira(c.walletPending)} pending</p>
                      )}
                    </TableCell>
                    <TableCell>
                      {c.referral ? (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold tracking-wider">{c.referral.code}</span>
                            {c.referral.isActive ? (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                Active
                              </span>
                            ) : (
                              <span className="rounded-full border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700">
                                Revoked
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            {describeReward(c.referral.rewardType, c.referral.rewardValue)} · {c.referral.referredPaid} referred
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Not a referrer</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${c.fullName}`}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          {canEdit && !c.referral && (
                            <DropdownMenuItem
                              onClick={() =>
                                setDraft({
                                  customerId: c.id,
                                  name: c.fullName,
                                  code: suggestCode(c.fullName),
                                  rewardType: "percent",
                                  rewardValue: "5",
                                  isActive: true,
                                })
                              }
                            >
                              <UserPlus className="mr-2 h-4 w-4" /> Enable referral
                            </DropdownMenuItem>
                          )}
                          {canEdit && c.referral && (
                            <DropdownMenuItem
                              onClick={() =>
                                setDraft({
                                  customerId: c.id,
                                  name: c.fullName,
                                  code: c.referral!.code,
                                  rewardType: c.referral!.rewardType,
                                  rewardValue: String(c.referral!.rewardValue),
                                  isActive: c.referral!.isActive,
                                })
                              }
                            >
                              <Pencil className="mr-2 h-4 w-4" /> Edit code &amp; reward
                            </DropdownMenuItem>
                          )}
                          {canEdit && c.referral?.isActive && (
                            <DropdownMenuItem
                              disabled={busy}
                              className="text-red-700 focus:text-red-800"
                              onClick={() => {
                                if (
                                  confirm(
                                    `Revoke ${c.fullName}'s code ${c.referral!.code}? The code and link stop working immediately, and unpaid bookings made with it will not earn.`
                                  )
                                ) {
                                  void run(
                                    { action: "set_active", id: c.referral!.id, isActive: false },
                                    `${c.referral!.code} revoked`
                                  );
                                }
                              }}
                            >
                              <Ban className="mr-2 h-4 w-4" /> Revoke referral
                            </DropdownMenuItem>
                          )}
                          {canEdit && c.referral && !c.referral.isActive && (
                            <DropdownMenuItem
                              disabled={busy}
                              onClick={() =>
                                run({ action: "set_active", id: c.referral!.id, isActive: true }, `${c.referral!.code} restored`)
                              }
                            >
                              <RotateCcw className="mr-2 h-4 w-4" /> Restore referral
                            </DropdownMenuItem>
                          )}
                          {c.referral && data && (
                            <DropdownMenuItem
                              onClick={() => {
                                navigator.clipboard.writeText(data.linkBase + encodeURIComponent(c.referral!.code));
                                toast.success("Referral link copied");
                              }}
                            >
                              <Copy className="mr-2 h-4 w-4" /> Copy referral link
                            </DropdownMenuItem>
                          )}
                          {(canEdit || c.referral) && <DropdownMenuSeparator />}
                          <DropdownMenuItem onClick={() => setHistoryFor({ customerId: c.id, fullName: c.fullName })}>
                            <History className="mr-2 h-4 w-4" /> Wallet &amp; history
                          </DropdownMenuItem>
                          {!canEdit && !c.referral && (
                            <DropdownMenuItem disabled>
                              <Gift className="mr-2 h-4 w-4" /> Owner can enable referral
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* ── Pagination ───────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3 px-1 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <div>
          Showing <span className="font-medium text-foreground">{firstRow}</span>–
          <span className="font-medium text-foreground">{lastRow}</span> of{" "}
          <span className="font-medium text-foreground">{total.toLocaleString("en-NG")}</span> customers
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={String(pageSize)}
            onValueChange={(v) => {
              setPageSize(Number(v));
              setPage(1);
            }}
          >
            <SelectTrigger className="h-8 w-28 border-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[10, 20, 50, 100].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n} / page
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
            <ChevronLeft className="h-4 w-4" /> Prev
          </Button>
          <span className="whitespace-nowrap">
            Page <span className="font-medium text-foreground">{page}</span> of {pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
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
