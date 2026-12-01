import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { CustomersTable } from "@/components/admin/customers-table";

export const metadata = {
  title: "Customers — Castle Academy Admin",
};

// Every admin can view; referral and wallet changes are owner-only
// (enforced by POST /api/admin/referrals).
export default function CustomersPage() {
  return (
    <div className="flex-1 p-6 lg:p-8 pt-20 lg:pt-8">
      <AdminPageHeader
        title="Customers"
        description="Every registered customer account, with bookings, spend, wallet and referral status."
      />
      <CustomersTable />
    </div>
  );
}
