import { ROUTES } from "@/constants";
import { getSessionPermissions, type AppRole } from "@/lib/auth";
import type { RolePermissions } from "@/types/admin";
import { canAccessPath } from "@/utils/rolesUsers";

export type NavItem = {
  label: string;
  href: string;
  icon:
    | "dashboard"
    | "inventory"
    | "box"
    | "cart"
    | "truck"
    | "users"
    | "customers"
    | "roles"
    | "source"
    | "items"
    | "phone"
    | "package"
    | "bell"
    | "zip";
  badge?: number;
};

export type NavSection = {
  title: string;
  items: NavItem[];
};

export const SUPERADMIN_NAV_SECTIONS: NavSection[] = [
  {
    title: "MAIN",
    items: [
      { label: "Dashboard", href: ROUTES.dashboard, icon: "dashboard" },
      { label: "Distributors", href: ROUTES.distributors, icon: "truck" },
      { label: "Source", href: ROUTES.source, icon: "source" },
      { label: "Items", href: ROUTES.items, icon: "items" },
      {
        label: "Products For Sale",
        href: ROUTES.productsForSale,
        icon: "phone",
      },
      {
        label: "Distributors Orders",
        href: ROUTES.productOrders,
        icon: "cart",
      },
      { label: "Inventory", href: ROUTES.inventory, icon: "inventory" },
    ],
  },
  {
    title: "CUSTOMER",
    items: [
      { label: "Customers", href: ROUTES.customers, icon: "customers" },
      {
        label: "Customer Orders",
        href: ROUTES.customerOrders,
        icon: "roles",
      },
    ],
  },
  {
    title: "WAREHOUSE",
    items: [
      {
        label: "Distributor Receiving",
        href: ROUTES.distributorDeliveries,
        icon: "cart",
      },
      {
        label: "Cooler Packing",
        href: ROUTES.packingCoolers,
        icon: "package",
      },
      {
        label: "Packer Manager",
        href: ROUTES.packerManager,
        icon: "package",
      },
    ],
  },
  {
    title: "SETTINGS",
    items: [
      { label: "Roles", href: ROUTES.roles, icon: "roles" },
      {
        label: "Notifications",
        href: ROUTES.notifications,
        icon: "bell",
      },
      { label: "Zip code", href: ROUTES.zipCodes, icon: "zip" },
    ],
  },
];

/** @deprecated Prefer SUPERADMIN_NAV_SECTIONS / getNavSections */
export const NAV_SECTIONS = SUPERADMIN_NAV_SECTIONS;

function resolveNavPermissions(
  input?: AppRole | null | RolePermissions,
): RolePermissions {
  if (input && typeof input === "object") return input;
  return getSessionPermissions();
}

/** Sections and links the signed-in user is allowed to open. */
export function getNavSections(
  roleOrPermissions?: AppRole | null | RolePermissions,
): NavSection[] {
  const permissions = resolveNavPermissions(roleOrPermissions);
  return SUPERADMIN_NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) =>
      canAccessPath(permissions, item.href),
    ),
  })).filter((section) => section.items.length > 0);
}

/** First page this user can open. */
export function getRoleHome(
  roleOrPermissions?: AppRole | null | RolePermissions,
): string | null {
  const permissions = resolveNavPermissions(roleOrPermissions);
  for (const section of SUPERADMIN_NAV_SECTIONS) {
    for (const item of section.items) {
      if (canAccessPath(permissions, item.href)) return item.href;
    }
  }
  if (permissions.sidebarDashboard) return ROUTES.dashboard;
  return null;
}
