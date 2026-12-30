export type AdminItemCategory =
  | "Meat"
  | "Poultry"
  | "Seafood"
  | "Pork"
  | "Vegetables"
  | "Fruits"
  | "Dairy"
  | "Grain"
  | "Specials";

export type AdminProductOrderStatus = "In Progress" | "Completed" | "Canceled";

export type AdminCustomerOrderStatus =
  "In Progress" | "Packing" | "Delivering" | "Completed" | "Canceled";

export type AdminItemSupplier = {
  supplierName: string;
  source: string;
  quantity: number;
  purchasePrice: number;
  lastDelivered: string;
  itemUnit: string;
};

export type AdminItem = {
  id: string;
  name: string;
  sku: string;
  category: AdminItemCategory;
  sellingPrice: number;
  unit: string;
  totalQuantity: number;
  suppliers: AdminItemSupplier[];
  live: boolean;
};

export type AdminProductOrderLine = {
  name: string;
  quantity: number;
  price: number;
  unit: string;
};

export type AdminProductOrder = {
  id: string;
  supplierName: string;
  companyName: string;
  status: AdminProductOrderStatus;
  creationDate: string;
  deliveryDate: string;
  createdBy: string;
  items: AdminProductOrderLine[];
};

export type AdminCustomerOrderItem = {
  itemName: string;
  /** Catalog source / farm name shown under the item. */
  sourceName: string;
  quantity: number;
  unit: string;
  pricePerUnit: number;
  totalPrice: number;
};

export type AdminCustomerOrder = {
  id: string;
  /** UUID for GET /orders/:id. */
  recordId?: string;
  orderDate: string;
  deliveryDate: string;
  deliveryAddress: string;
  orderPrice: number;
  paymentStatus: string;
  status: AdminCustomerOrderStatus;
  items: AdminCustomerOrderItem[];
  packerAssigned?: string;
  coolerIds?: string[];
  packingNotes?: string;
  /** Customer's delivery instructions (client note). */
  customerNotes?: string;
  orderedAt?: string;
  returnedBottles?: number;
  bottleCreditApplied?: number;
  /** Credit earned from bottles returned with this order, in dollars. */
  bottleCreditEarned?: number;
};

export type AdminCustomer = {
  id: string;
  /** UUID for GET /users/:id. */
  recordId?: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  street?: string;
  apt?: string;
  city?: string;
  state?: string;
  shortLocation: string;
  fullAddress: string;
  orderQuantity: number;
  lastOrderedDate: string;
  lifetimeTotal: number;
  /** Unused milk-bottle return credit, in dollars. */
  bottleCredit?: number;
  blocked?: boolean;
  subscribed?: boolean;
  customerTag?: "VIP" | "Special" | "Regular" | "";
  deliveryDay?: string;
  deliveryDayOverride?: string;
  secondStreet?: string;
  secondApt?: string;
  secondCity?: string;
  secondState?: string;
  secondZip?: string;
  secondDeliveryDay?: string;
  secondDeliveryDayOverride?: string;
  /**
   * Whether the API record carries second-address / delivery-day override
   * fields. Undefined means unknown (e.g. demo data), treated as supported.
   */
  supportsSecondAddress?: boolean;
  supportsDeliveryDayOverride?: boolean;
  flagged?: boolean;
  zip?: string;
  orders: AdminCustomerOrder[];
};

export type RolePermissions = {
  /** Route/home access; not shown in Role Management checklist. */
  sidebarDashboard: boolean;

  accessDistributors: boolean;
  distributorsCreate: boolean;
  distributorsEdit: boolean;
  distributorsDelete: boolean;

  accessSource: boolean;
  sourceCreate: boolean;
  sourceEdit: boolean;
  sourceRemove: boolean;

  accessItemSetup: boolean;
  itemsCreate: boolean;
  itemsEdit: boolean;
  itemsRemove: boolean;
  itemsEditPricing: boolean;

  accessProductsForSale: boolean;
  productsAddItem: boolean;
  productsRemove: boolean;
  productsToggleLive: boolean;
  productsChangePlacement: boolean;
  productsView: boolean;

  accessDistributorOrders: boolean;
  distributorOrdersFromCustomerList: boolean;
  distributorOrdersCreateCustom: boolean;
  distributorOrdersAccessDelivered: boolean;

  accessInventory: boolean;
  inventoryStockItems: boolean;
  inventoryChangeLocation: boolean;
  inventoryEditQuantity: boolean;

  accessCustomers: boolean;
  customersViewDetails: boolean;
  customersEdit: boolean;

  accessCustomerOrders: boolean;
  customerOrdersViewDetails: boolean;
  customerOrdersChangeStatuses: boolean;
  customerOrdersStatusHover: boolean;
  customerOrdersAccessCompleted: boolean;

  accessReceiving: boolean;
  receivingValidate: boolean;
  receivingEdit: boolean;

  accessCoolerPacking: boolean;
  coolerPackingMakeActions: boolean;

  accessPackerManager: boolean;
  packerManagerViewCustomerDetails: boolean;
  packerManagerAssignPacker: boolean;

  accessRoles: boolean;
  rolesAddUser: boolean;
  rolesAccessManagement: boolean;

  accessNotifications: boolean;
  notificationsCreate: boolean;
  notificationsEdit: boolean;
  notificationsDelete: boolean;

  accessZipCodes: boolean;
  zipCodesCreate: boolean;
  zipCodesDelete: boolean;
};

export type RoleUser = {
  id: string;
  /** UUID for GET /users/:id. */
  recordId?: string;
  /** Business code shown in the Roles ID column. */
  roleCode?: string;
  roleId?: string;
  name: string;
  email: string;
  phone: string;
  type: "Superadmin" | "Manager" | "Warehouse Worker" | "Driver" | string;
  permissions: RolePermissions;
  /**
   * Backend strings granted to this user on top of the role (`personalPermissions`).
   * Undefined until loaded from the server.
   */
  personalPermissions?: string[];
  /** Demo-only stored password; empty/omit means unchanged on edit (§11). */
  password?: string;
};

/** Named role template editable in Role Management modal. */
export type ManagedRole = {
  id: string;
  roleCode?: string;
  recordId?: string;
  name: string;
  /** Original API `name`, sent back when the display label was not edited. */
  apiName?: string;
  /** Backend permission strings as last loaded or saved. */
  apiPermissions?: string[];
  permissions: RolePermissions;
};
