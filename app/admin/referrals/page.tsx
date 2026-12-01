import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { ReferralManager } from "@/components/admin/referral-manager";

export const metadata = {
  title: "Referrals — Castle Academy Admin",
};

// Every admin can view; changes are owner-only (enforced by /api/admin/referrals).
export default function ReferralsPage() {
  return (
    <div className="flex-1 p-6 lg:p-8 pt-20 lg:pt-8">
      <AdminPageHeader
        title="Referrals & Wallets"
        description="Invite chosen customers to refer others, set what each one earns, and manage wallet balances."
      />
      <ReferralManager />
    </div>
  );
}
