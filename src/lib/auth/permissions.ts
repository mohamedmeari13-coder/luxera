/*
 * What staff can do. Every admin action checks one of these codes on the server; hiding a button is
 * never the protection. Roles are bundles of codes and can be adjusted in the admin panel.
 */
export const permissionList = [
  {
    code: "dashboard.view",
    area: "dashboard",
    description: "See sales figures and the overview",
  },
  {
    code: "products.view",
    area: "catalog",
    description: "See products, prices and stock",
  },
  {
    code: "products.edit",
    area: "catalog",
    description: "Create and edit products, photos and categories",
  },
  {
    code: "products.delete",
    area: "catalog",
    description: "Archive or delete products",
  },
  {
    code: "products.costs",
    area: "catalog",
    description: "See cost prices and margins",
  },
  {
    code: "inventory.adjust",
    area: "catalog",
    description: "Change stock levels",
  },
  {
    code: "orders.view",
    area: "orders",
    description: "See orders and customer delivery details",
  },
  {
    code: "orders.edit",
    area: "orders",
    description: "Change order status, notes and items",
  },
  {
    code: "orders.refund",
    area: "orders",
    description: "Send refunds through the payment provider",
  },
  {
    code: "shipping.manage",
    area: "orders",
    description: "Create labels, register shipments and edit tracking",
  },
  {
    code: "returns.manage",
    area: "orders",
    description: "Approve, receive and close returns",
  },
  {
    code: "customers.view",
    area: "customers",
    description: "See customer profiles and order history",
  },
  {
    code: "customers.edit",
    area: "customers",
    description: "Edit customers, suspend accounts, handle deletion requests",
  },
  {
    code: "reviews.moderate",
    area: "customers",
    description: "Approve or reject reviews",
  },
  {
    code: "marketing.manage",
    area: "marketing",
    description: "Coupons, promotions, banners and campaigns",
  },
  {
    code: "content.edit",
    area: "content",
    description: "Homepage, collections, blog, legal pages and translations",
  },
  {
    code: "settings.store",
    area: "settings",
    description: "Markets, countries, currencies, languages and store details",
  },
  {
    code: "settings.payments",
    area: "settings",
    description: "Switch payment providers on or off",
  },
  {
    code: "settings.shipping",
    area: "settings",
    description: "Shipping zones, methods and carriers",
  },
  {
    code: "settings.tax",
    area: "settings",
    description: "Tax rules and customs settings",
  },
  {
    code: "settings.messages",
    area: "settings",
    description: "Email, SMS and WhatsApp settings and templates",
  },
  {
    code: "staff.manage",
    area: "security",
    description: "Add staff, change roles and permissions",
  },
  {
    code: "security.view",
    area: "security",
    description: "See the audit log, sign-in history and alerts",
  },
] as const;

export type PermissionCode = (typeof permissionList)[number]["code"];

const all = permissionList.map((p) => p.code);
const allExcept = (...excluded: PermissionCode[]) =>
  all.filter((code) => !excluded.includes(code));

export const systemRoles: Array<{
  code: string;
  name: string;
  description: string;
  permissions: PermissionCode[];
}> = [
  {
    code: "owner",
    name: "Owner",
    description: "Everything, including staff and security",
    permissions: all,
  },
  {
    code: "manager",
    name: "Store manager",
    description:
      "Runs the store day to day; cannot manage staff or payment providers",
    permissions: allExcept("staff.manage", "settings.payments"),
  },
  {
    code: "catalog",
    name: "Catalog",
    description: "Products, photos, prices and stock",
    permissions: [
      "dashboard.view",
      "products.view",
      "products.edit",
      "inventory.adjust",
    ],
  },
  {
    code: "fulfilment",
    name: "Orders and shipping",
    description: "Prepares, ships and tracks orders; handles returns",
    permissions: [
      "orders.view",
      "orders.edit",
      "shipping.manage",
      "returns.manage",
      "products.view",
    ],
  },
  {
    code: "support",
    name: "Customer care",
    description: "Answers customers; sees their orders; cannot refund",
    permissions: [
      "orders.view",
      "customers.view",
      "returns.manage",
      "reviews.moderate",
    ],
  },
  {
    code: "content",
    name: "Content and marketing",
    description:
      "Pages, collections, blog, translations, coupons and campaigns",
    permissions: [
      "products.view",
      "content.edit",
      "marketing.manage",
      "reviews.moderate",
    ],
  },
  {
    code: "finance",
    name: "Finance",
    description: "Sales figures, costs, refunds and tax settings",
    permissions: [
      "dashboard.view",
      "orders.view",
      "orders.refund",
      "products.view",
      "products.costs",
      "settings.tax",
    ],
  },
];
