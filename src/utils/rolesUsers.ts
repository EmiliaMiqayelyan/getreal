import type { ManagedRole, RolePermissions, RoleUser } from "@/types/admin";
import { ADMIN_USERS } from "@/data/admin";
import {
  getRole,
  getSessionPermissionNames,
  getSessionProfile,
} from "@/lib/auth";
import {
  ADMIN_ROLE_PERMISSIONS,
  MANAGER_ROLE_PERMISSIONS,
  WAREHOUSE_ROLE_PERMISSIONS,
  grantsAnyApiPermission,
  grantsApiPermissions,
  normalizePermissions,
} from "@/utils/rolePermissions";

const USERS_STORAGE_KEY = "getreal.roles.users";
const ROLES_STORAGE_KEY = "getreal.roles.templates";

function hasNewPermissionShape(
  permissions: Partial<RolePermissions> | null | undefined,
): boolean {
  return Boolean(permissions && "accessDistributors" in permissions);
}

function normalizeUser(user: RoleUser): RoleUser {
  const type = user.type?.toLowerCase() ?? "";
  if (type.includes("super") && !user.personalPermissions?.length) {
    return { ...user, permissions: { ...ADMIN_ROLE_PERMISSIONS } };
  }
  if (!hasNewPermissionShape(user.permissions)) {
    if (type.includes("manager")) {
      return { ...user, permissions: { ...MANAGER_ROLE_PERMISSIONS } };
    }
    if (type.includes("warehouse")) {
      return { ...user, permissions: { ...WAREHOUSE_ROLE_PERMISSIONS } };
    }
  }
  return {
    ...user,
    permissions: normalizePermissions(user.permissions),
  };
}

function normalizeManagedRole(role: ManagedRole): ManagedRole {
  const name = role.name?.toLowerCase() ?? "";
  if (!hasNewPermissionShape(role.permissions)) {
    if (name.includes("manager")) {
      return { ...role, permissions: { ...MANAGER_ROLE_PERMISSIONS } };
    }
    if (name.includes("warehouse")) {
      return { ...role, permissions: { ...WAREHOUSE_ROLE_PERMISSIONS } };
    }
  }
  return {
    ...role,
    permissions: normalizePermissions(role.permissions),
  };
}

export function loadRoleUsers(): RoleUser[] {
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (!raw) return structuredClone(ADMIN_USERS).map(normalizeUser);
    const parsed = JSON.parse(raw) as RoleUser[];
    if (!Array.isArray(parsed) || !parsed.length) {
      return structuredClone(ADMIN_USERS).map(normalizeUser);
    }
    return parsed.map(normalizeUser);
  } catch {
    return structuredClone(ADMIN_USERS).map(normalizeUser);
  }
}

export function saveRoleUsers(users: RoleUser[]): void {
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
  } catch {
    // ignore quota / private mode
  }
}

/** Seed role templates until Roles API owns this list. */
export const DEFAULT_MANAGED_ROLES: ManagedRole[] = [];

export function loadManagedRoles(): ManagedRole[] {
  try {
    const raw = localStorage.getItem(ROLES_STORAGE_KEY);
    if (!raw)
      return structuredClone(DEFAULT_MANAGED_ROLES).map(normalizeManagedRole);
    const parsed = JSON.parse(raw) as ManagedRole[];
    if (!Array.isArray(parsed)) {
      return structuredClone(DEFAULT_MANAGED_ROLES).map(normalizeManagedRole);
    }
    return parsed.map(normalizeManagedRole);
  } catch {
    return structuredClone(DEFAULT_MANAGED_ROLES).map(normalizeManagedRole);
  }
}

export function saveManagedRoles(roles: ManagedRole[]): void {
  try {
    localStorage.setItem(ROLES_STORAGE_KEY, JSON.stringify(roles));
  } catch {
    // ignore
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Demo password policy: min 6 chars, at least one letter and one number. */
export function isValidPassword(password: string): boolean {
  if (password.length < 6) return false;
  return /[A-Za-z]/.test(password) && /\d/.test(password);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim());
}

export type UserFormErrors = {
  name?: string;
  email?: string;
  password?: string;
  phone?: string;
  type?: string;
};

export function validateUserForm(input: {
  name: string;
  email: string;
  password: string;
  phone: string;
  type: string;
  /** When editing, empty password is allowed (§11). */
  isEdit: boolean;
}): UserFormErrors {
  const errors: UserFormErrors = {};

  if (!input.name.trim()) errors.name = "Name is required.";
  if (!input.email.trim()) errors.email = "Email is required.";
  else if (!isValidEmail(input.email)) {
    errors.email = "Enter a valid email address.";
  }

  if (!input.isEdit) {
    if (!input.password) errors.password = "Password is required.";
    else if (!isValidPassword(input.password)) {
      errors.password =
        "Password must be at least 6 characters and include a letter and a number.";
    }
  } else if (input.password && !isValidPassword(input.password)) {
    errors.password =
      "Password must be at least 6 characters and include a letter and a number.";
  }

  if (!input.phone.trim()) errors.phone = "Phone is required.";
  if (!input.type) errors.type = "Role Name is required.";

  return errors;
}

/** Map route path → page-access permission key for UI enforcement. */
export const ROUTE_PERMISSION_KEY: Record<string, keyof RolePermissions> = {
  "/dashboard": "sidebarDashboard",
  "/distributors": "accessDistributors",
  "/source": "accessSource",
  "/items": "accessItemSetup",
  "/products-for-sale": "accessProductsForSale",
  "/product-orders": "accessDistributorOrders",
  "/customers": "accessCustomers",
  "/customer-orders": "accessCustomerOrders",
  "/inventory": "accessInventory",
  "/distributor-deliveries": "accessReceiving",
  "/packing-coolers": "accessCoolerPacking",
  "/packer-manager": "accessPackerManager",
  "/roles": "accessRoles",
  "/notifications": "accessNotifications",
  "/zip-codes": "accessZipCodes",
};

/**
 * Permissions required to load the page. A shared string such as `read:orders`
 * is not enough when the page calls a stricter endpoint.
 * Values are AND'd unless the route is listed in PAGE_ANY_OF_PERMISSIONS.
 */
const PAGE_REQUIRED_PERMISSIONS: Record<string, string[]> = {
  "/dashboard": ["view:dashboard"],
  "/distributors": ["read:distributors"],
  "/source": ["manage:sources"],
  "/items": ["read:inventory"],
  "/products-for-sale": ["read:products"],
  "/product-orders": ["manage:orders"],
  "/customers": ["read:users"],
  "/customer-orders": ["read:orders"],
  "/inventory": ["read:inventory"],
  "/distributor-deliveries": ["read:receiving"],
  "/packing-coolers": ["read:coolers", "read:orders"],
  "/packer-manager": ["read:users", "read:orders"],
  "/roles": ["read:roles"],
  "/notifications": ["manage:notifications"],
  "/zip-codes": ["manage:zip_codes"],
};

/**
 * Routes that accept any one of these permissions.
 * Zip codes: backend accepts manage:zip_codes|orders|users for writes; also
 * allow Settings peers so existing admin JWTs (pre-zip permission) still see the page.
 */
const PAGE_ANY_OF_PERMISSIONS: Record<string, string[]> = {
  "/zip-codes": [
    "manage:zip_codes",
    "manage:orders",
    "manage:users",
    "manage:notifications",
    "read:roles",
  ],
};

/**
 * Built-in roles only open the pages that belong to that job.
 * Custom roles fall through and use the permission list above.
 */
const ROLE_PAGE_ALLOW: Record<string, readonly string[] | "*"> = {
  admin: "*",
  superadmin: "*",
  packer: ["/packing-coolers"],
  driver: ["/customer-orders"],
  warehouse: [
    "/distributor-deliveries",
    "/inventory",
    "/packing-coolers",
    "/packer-manager",
  ],
  distributor: ["/distributors"],
  customer: [],
};

function matchedAppRoute(pathname: string): string | undefined {
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  return Object.keys(ROUTE_PERMISSION_KEY)
    .sort((left, right) => right.length - left.length)
    .find((route) => path === route || path.startsWith(`${route}/`));
}

export function permissionKeyForPath(
  pathname: string,
): keyof RolePermissions | undefined {
  const route = matchedAppRoute(pathname);
  return route ? ROUTE_PERMISSION_KEY[route] : undefined;
}

function roleAllowsPage(route: string): boolean {
  const role = (getSessionProfile().role || getRole() || "")
    .trim()
    .toLowerCase();
  if (!role) return true;
  const allow = ROLE_PAGE_ALLOW[role];
  if (!allow) return true;
  if (allow === "*") return true;
  return allow.includes(route);
}

export function canAccessPath(
  permissions: RolePermissions | null | undefined,
  pathname: string,
): boolean {
  if (!permissions) return false;
  const route = matchedAppRoute(pathname);
  if (!route) return false;
  const held = getSessionPermissionNames();
  const anyOf = PAGE_ANY_OF_PERMISSIONS[route];
  if (anyOf) {
    if (!grantsAnyApiPermission(held, anyOf)) return false;
  } else {
    const required = PAGE_REQUIRED_PERMISSIONS[route];
    if (!required || !grantsApiPermissions(held, required)) {
      return false;
    }
  }
  return roleAllowsPage(route);
}
