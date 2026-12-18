import Link from "next/link";
import { staffSignOut } from "@/app/admin/actions/auth";
import { AdminNav, type AdminNavGroup } from "@/components/admin/AdminNav";
import { paymentMode } from "@/lib/payments/registry";
import { can } from "@/lib/staff/core";
import { requireStaff } from "@/lib/staff/session";
import { getBrandName } from "@/lib/store-settings";

export default async function AdminPanelLayout({
  children,
}: LayoutProps<"/admin">) {
  const member = await requireStaff();
  const brand = await getBrandName();
  const allowed = (items: Array<[string, string, boolean]>) =>
    items.filter(([, , ok]) => ok).map(([href, label]) => ({ href, label }));
  const groups: AdminNavGroup[] = [
    {
      label: null,
      items: allowed([
        ["/admin", "Overview", can(member, "dashboard.view")],
        ["/admin/orders", "Orders", can(member, "orders.view")],
        ["/admin/customers", "Customers", can(member, "customers.view")],
        ["/admin/reviews", "Reviews", can(member, "reviews.moderate")],
        ["/admin/inbox", "Contact messages", can(member, "customers.view")],
        ["/admin/messages", "Message log", can(member, "settings.messages")],
      ]),
    },
    {
      label: "Catalogue",
      items: allowed([
        ["/admin/products", "Products", can(member, "products.view")],
        ["/admin/categories", "Categories", can(member, "products.view")],
        ["/admin/inventory", "Inventory", can(member, "products.view")],
      ]),
    },
    {
      label: "Marketing",
      items: allowed([
        [
          "/admin/marketing/banners",
          "Homepage banners",
          can(member, "marketing.manage"),
        ],
        [
          "/admin/marketing/campaigns",
          "Campaigns",
          can(member, "marketing.manage"),
        ],
        [
          "/admin/marketing/subscribers",
          "Newsletter list",
          can(member, "marketing.manage"),
        ],
        [
          "/admin/marketing/coupons",
          "Discount codes",
          can(member, "marketing.manage"),
        ],
        [
          "/admin/marketing/flash-sales",
          "Flash sales",
          can(member, "marketing.manage"),
        ],
        [
          "/admin/marketing/loyalty",
          "Points and referrals",
          can(member, "marketing.manage"),
        ],
        [
          "/admin/marketing/bags",
          "Unfinished bags",
          can(member, "marketing.manage"),
        ],
      ]),
    },
    {
      label: "Content",
      items: allowed([
        ["/admin/content/pages", "Store pages", can(member, "content.edit")],
        [
          "/admin/content/collections",
          "Collections",
          can(member, "content.edit"),
        ],
        [
          "/admin/content/articles",
          "Journal and guides",
          can(member, "content.edit"),
        ],
        [
          "/admin/content/faq",
          "Questions and answers",
          can(member, "content.edit"),
        ],
        [
          "/admin/content/search",
          "Search and sharing",
          can(member, "content.edit"),
        ],
        [
          "/admin/content/translations",
          "Translations",
          can(member, "content.edit"),
        ],
      ]),
    },
    {
      label: "Settings",
      items: allowed([
        [
          "/admin/settings/payments",
          "Payments",
          can(member, "settings.payments"),
        ],
        [
          "/admin/settings/shipping",
          "Shipping",
          can(member, "settings.shipping"),
        ],
        ["/admin/settings/tax", "Tax", can(member, "settings.tax")],
        [
          "/admin/settings/messages",
          "Messages",
          can(member, "settings.messages"),
        ],
        [
          "/admin/settings/currencies",
          "Currencies",
          can(member, "settings.store"),
        ],
        ["/admin/settings", "Other settings", can(member, "settings.store")],
      ]),
    },
    {
      label: "Team",
      items: allowed([
        ["/admin/staff", "Staff", can(member, "staff.manage")],
        ["/admin/roles", "Roles", can(member, "staff.manage")],
        ["/admin/security", "Security", can(member, "security.view")],
        ["/admin/account", "Your account", true],
      ]),
    },
  ].filter((group) => group.items.length > 0);
  const mode = paymentMode();

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="flex shrink-0 flex-col gap-6 border-b border-line bg-sand/45 px-4 py-5 lg:sticky lg:top-0 lg:h-dvh lg:w-60 lg:overflow-y-auto lg:border-e lg:border-b-0">
        <div className="flex items-center justify-between gap-4 px-3 lg:flex-col lg:items-start lg:gap-1">
          <Link href="/admin" className="font-display text-2xl">
            {brand}
          </Link>
          <span className="text-xs text-taupe">
            {mode === "live" ? "Live payments" : "Test payments"}
          </span>
        </div>
        <AdminNav groups={groups} />
        <div className="mt-auto hidden flex-col gap-2 border-t border-line px-3 pt-4 text-sm lg:flex">
          <p className="flex flex-col">
            <span className="font-medium">{member.displayName}</span>
            <span className="break-all text-taupe">{member.email}</span>
          </p>
          <form action={staffSignOut}>
            <button
              type="submit"
              className="text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
            >
              Sign out
            </button>
          </form>
          <Link
            href="/en"
            className="text-taupe underline decoration-line underline-offset-4 hover:text-onyx"
          >
            View the store
          </Link>
        </div>
      </aside>
      <main
        id="main"
        className="flex min-w-0 flex-1 flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10"
      >
        {children}
      </main>
    </div>
  );
}
