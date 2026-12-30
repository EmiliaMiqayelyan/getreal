/** Generic API envelope from GetReal backend */
export type ApiEnvelope<T> = {
  status?: string;
  message?: string;
  data?: T;
  errors?: Array<{ field?: string; message?: string }>;
};

export type ApiProduct = {
  id?: string;
  /** Business code, e.g. PR-A724549F. This is the public product id. */
  productId?: string;
  itemId?: string;
  merchandisingName?: string;
  description?: string | null;
  marginSugPrice?: number;
  sellingPrice?: number;
  finalMargin?: string | null;
  isLive?: boolean;
  /** When true, order quantity is capped at currently available inventory. */
  limitOrderQuantityToAvailableInventory?: boolean;
  limit_order_quantity_to_available_inventory?: boolean;
  /** Older admin alias for limitOrderQuantityToAvailableInventory. */
  limitOrderQuantityToInventory?: boolean;
  /** Snake-case alias some product payloads use for limitOrderQuantityToInventory. */
  limit_order_quantity_to_inventory?: boolean;
  /** Units still available to order after open customer orders. */
  availableQuantity?: number;
  position?: number;
  /** Legacy fields from older collection */
  name?: string;
  categoryNames?: string[];
  type?: string;
  price?: number;
  createdAt?: string;
  updatedAt?: string;
};

export type ApiCategory = {
  id?: string;
  categoryCode?: string;
  name?: string;
  position?: number;
  createdAt?: string;
  updatedAt?: string;
};

export type ApiSubcategory = {
  id?: string;
  subcategoryCode?: string;
  name?: string;
  categoryId?: string;
  category?: string | { id?: string; name?: string };
  position?: number;
  createdAt?: string;
  updatedAt?: string;
};

/** UI/catalog representation of a subcategory (name keyed by category). */
export type CatalogSubcategory = {
  id?: string;
  /** UUID for subcategory routes. `id` may be the model code shown in the UI. */
  recordId?: string;
  name: string;
  category: string;
  categoryId?: string;
  /** 1-based order within the parent category. */
  position?: number;
};

export type ApiItemPhoto = {
  url: string;
  isPrimary: boolean;
};

export type ApiItem = {
  id?: string;
  itemCode?: string;
  name?: string;
  categoryId?: string;
  subcategoryId?: string | null;
  distributorId?: string;
  sourceId?: string | null;
  /** Integer cents. Backend derives costPerUnit = buyingPrice / contents. */
  buyingPrice?: number;
  contents?: number;
  /** Backend-computed cost per unit/piece in cents. */
  costPerUnit?: number;
  /** Free-form unit label, e.g. Unit / Case. */
  buyingUnit?: string | null;
  singleItemUnit?: string | null;
  /**
   * Customer-facing weight label.
   * One of: 2 oz, 4 oz (1/4 lb), 6 oz, 8 oz (1/2 lb), 10 oz,
   * 12 oz (3/4 lb), 16 oz = lb.
   */
  merchandiseWeight?: string | null;
  /** Snake-case alias some item payloads use for merchandiseWeight. */
  merchandise_weight?: string | null;
  /** Total case weight in lbs when buying by lbs/case. */
  totalCaseWeight?: number | string | null;
  /** Snake-case alias some item payloads use for totalCaseWeight. */
  total_case_weight?: number | string | null;
  /** Up to 3 photos. The primary photo is the one with isPrimary. */
  photos?: ApiItemPhoto[] | null;
  merchandisingName?: string;
  description?: string | null;
  preOrderInformation?: string | null;
  /** Older responses used this name. */
  preorderInfo?: string | null;
  category?: string;
  subcategory?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ApiDistributorContact = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  title?: string;
};

/** Backend shape: `{ "Mon": "08:00", "Wed": "09:30" }` */
export type ApiDeliverySchedule = Record<string, string>;

export type ApiDistributorDocument = {
  id?: string;
  name?: string;
  url?: string;
  size?: string;
};

export type ApiDistributor = {
  id?: string;
  distributorCode?: string;
  name?: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  paymentTerms?: string | null;
  deliverySchedule?: ApiDeliverySchedule | null;
  contacts?: ApiDistributorContact[] | null;
  documents?: ApiDistributorDocument[] | null;
  notes?: string | null;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ApiSource = {
  id?: string;
  sourceCode?: string;
  name?: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  logoUrl?: string | null;
  description?: string | null;
  distributorId?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ApiInventory = {
  id?: string;
  inventoryCode?: string;
  itemId?: string;
  itemCode?: string | null;
  /** Filled from a nested `item` when the list does not send a flat name. */
  itemName?: string | null;
  category?: string | null;
  subcategory?: string | null;
  quantity?: number;
  location?: string | null;
  /** Full address shown on the location hover. */
  address?: string | null;
  distributorOrderId?: string | null;
  /** Public order code for the Order ID column. Null when the lot has no order. */
  orderCode?: string | null;
  distributorName?: string | null;
  sourceName?: string | null;
  deliveryDate?: string | null;
  /**
   * Purchase date from GET /inventory. The price is `buyingPrice`.
   * Older payloads used this field for the price, so both are accepted.
   */
  purchased?: string | number | null;
  /** Purchase price in integer cents. */
  buyingPrice?: number | null;
  /** singleItemUnit || buyingUnit from the catalog item. */
  unit?: string | null;
  buyingUnit?: string | null;
  singleItemUnit?: string | null;
  expirationDate?: string | null;
  status?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** Quantity-edit history, when GET /inventory includes it. */
  editReasons?: Array<{
    at?: string;
    createdAt?: string;
    by?: string;
    userName?: string;
    reason?: string;
    purpose?: string;
  }>;
  adjustments?: Array<{
    at?: string;
    createdAt?: string;
    by?: string;
    userName?: string;
    reason?: string;
    purpose?: string;
  }>;
};

/** One fridge that still has this order line in stock. FIFO by expiration. */
export type ApiAvailableLocation = {
  id: string;
  location: string;
  quantity: number;
  expirationDate?: string | null;
  /** Distributor that supplied this lot. Falls back to the catalog item. */
  distributorName?: string | null;
  /** Catalog source for the item in this lot. */
  sourceName?: string | null;
};

/** Units already taken from one fridge for a packed order line. */
export type ApiItemPick = {
  inventoryRecordId: string;
  location?: string;
  quantity: number;
};

export type ApiUnavailableOrderItem = {
  productId?: string;
  name?: string;
  itemName?: string;
  quantity?: number;
  requestedQuantity?: number;
  reason?: string;
  unit?: string;
  /** Unit price in integer cents. */
  price?: number;
  unitPrice?: number;
};

export type ApiOrderItem = {
  productId?: string;
  name?: string;
  itemName?: string;
  quantity?: number;
  /** Unit price in integer cents. */
  price?: number;
  /** singleItemUnit || buyingUnit from the catalog item. */
  unit?: string;
  buyingUnit?: string | null;
  singleItemUnit?: string | null;
  frequency?: string;
  itemCode?: string | null;
  /** Catalog item id. Inventory lots are keyed by this, not the product id. */
  itemId?: string | null;
  categoryName?: string | null;
  subcategoryName?: string | null;
  distributorName?: string | null;
  sourceName?: string | null;
  expirationDate?: string | null;
  /** Packing: cooler UUID this line was packed into. */
  coolerId?: string | null;
  /**
   * Packing: first inventory lot this line was picked from.
   * Multi-fridge lines also send `picks`.
   */
  inventoryRecordId?: string | null;
  packed?: boolean;
  /** Units already taken for this line, including a partial save. */
  packedQuantity?: number | null;
  packed_quantity?: number | null;
  /** Fridges with stock, earliest expiration first. */
  availableLocations?: ApiAvailableLocation[] | null;
  /** Units still available across every fridge. */
  totalAvailableQuantity?: number | null;
  /** Where the packer took this line from. Null until it is packed. */
  picks?: ApiItemPick[] | null;
  /** Receiving: saved by POST /receiving/:orderId/validate. */
  status?: "accepted" | "rejected" | null;
  reasons?: string[] | null;
  evidenceUrls?: string[] | null;
};

export type ApiOrderCooler = {
  id?: string;
  coolerCode?: string | null;
};

export type ApiOrder = {
  id?: string;
  orderCode?: string;
  code?: string;
  type?: string;
  status?: string;
  distributorId?: string;
  customerId?: string;
  /** Customer record included on the order. The API names this relation `users`. */
  users?: ApiUser | ApiUser[] | null;
  /** The order's customer, picked from `users` by the server. */
  customer?: {
    id?: string;
    customerCode?: string | null;
    name?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
  } | null;
  communicationChannel?: string;
  deliveryDate?: string;
  /** Distributor shipment day. Prefer this over `deliveryDate` for Delivery Date. */
  distributorDeliveryDate?: string | null;
  items?: ApiOrderItem[];
  /** Excluded at checkout; not packed or charged. */
  unavailableItems?: ApiUnavailableOrderItem[];
  unavailable_items?: ApiUnavailableOrderItem[];
  /** Order total in integer cents. */
  totalPrice?: number;
  paymentStatus?: string;
  packerId?: string | null;
  /** Included packer, when the order has one. Null until assigned. */
  packer?: {
    id?: string | null;
    name?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    userCode?: string | null;
    packerCode?: string | null;
  } | null;
  coolerId?: string | null;
  /** Public cooler code assigned to the whole order, e.g. CLR-A02. */
  coolerCode?: string | null;
  /** Live orders include the assigned cooler records, not only `coolerId`. */
  cooler?: ApiOrderCooler | null;
  coolers?: Array<ApiOrderCooler | string> | null;
  packingStartedAt?: string | null;
  coolerReadyAt?: string | null;
  loadedAt?: string | null;
  packingNotes?: string | null;
  packing_notes?: string | null;
  /** Customer's delivery instructions. The API also returns them as `deliveryNotes`. */
  customerNotes?: string | null;
  customer_notes?: string | null;
  deliveryNotes?: string | null;
  delivery_notes?: string | null;
  packingDraft?: {
    items?: Array<{
      productId?: string;
      picks?: Array<{ inventoryRecordId?: string; quantity?: number }>;
    }>;
  } | null;
  packing_draft?: {
    items?: Array<{
      productId?: string;
      picks?: Array<{ inventoryRecordId?: string; quantity?: number }>;
    }>;
  } | null;
  /** On Route timestamp. `loadedAt` is the older field and may stay null. */
  onRouteAt?: string | null;
  deliveredAt?: string | null;
  /** Cooler temperature recorded when the order is marked delivered. */
  temperature?: number | null;
  coolerPickedUpAt?: string | null;
  returnedAt?: string | null;
  /** Milk bottles recorded when the order moved to cooler pickup. */
  returnedBottles?: number | null;
  returned_bottles?: number | null;
  /** Credit granted from this order's returned bottles, in cents. */
  bottleCreditGrantedCents?: number | null;
  bottle_credit_granted_cents?: number | null;
  /** Bottle credit applied as a discount on this order, in cents. */
  bottleCreditAppliedCents?: number | null;
  bottle_credit_applied_cents?: number | null;
  cancelledAt?: string | null;
  archivedAt?: string | null;
  receivedAt?: string | null;
  validatedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ApiDashboardStats = Record<string, unknown>;

export type ApiChartPoint = {
  name?: string;
  label?: string;
  value?: number;
  total?: number;
};

export type ApiUser = {
  id?: string;
  userCode?: string;
  roleCode?: string;
  distributorCode?: string;
  /** Public customer id shown in the Customers ID column. */
  customerCode?: string;
  distributor?:
    { distributorCode?: string; id?: string; name?: string } | string;
  email?: string;
  name?: string;
  role?: string;
  roleId?: string;
  status?: string;
  phone?: string;
  phoneNumber?: string;
  isBlocked?: boolean;
  firstName?: string;
  lastName?: string;
  address?: string | null;
  aptUnit?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
  secondAddress?: string | null;
  secondAptUnit?: string | null;
  secondCity?: string | null;
  secondState?: string | null;
  secondZipCode?: string | null;
  deliveryDay?: string | null;
  secondDeliveryDay?: string | null;
  deliveryDayOverride?: string | null;
  secondDeliveryDayOverride?: string | null;
  nextDeliveryDate?: string | null;
  heardFrom?: string | null;
  isSubscribed?: boolean;
  /** Unused milk-bottle return credit, in cents. */
  bottleCreditCents?: number | null;
  bottle_credit_cents?: number | null;
  /** Order count from the customers list. */
  orderCount?: number | null;
  /** Lifetime spend in cents. */
  totalAmount?: number | null;
  lastOrderDate?: string | null;
  /** Next or latest delivery timestamp. The table shows its weekday. */
  deliveryDate?: string | null;
  /** Role permissions plus `personalPermissions`. */
  permissions?: ApiRole["permissions"];
  /** Extra permissions granted to this user only, on top of the role. */
  personalPermissions?: string[] | null;
};

export type ApiRoleUser = {
  id?: string;
  userId?: string;
  userCode?: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  phoneNumber?: string | null;
  isBlocked?: boolean;
};

/** One roles-list row: a role, optionally with assigned users. */
export type ApiRole = {
  id?: string;
  roleId?: string;
  roleCode?: string;
  name?: string;
  roleName?: string;
  description?: string;
  permissions?: Array<
    string | { name?: string; key?: string; permission?: string; code?: string }
  > | null;
  user?: ApiRoleUser | null;
  users?: ApiRoleUser[] | null;
};

export type ApiNotificationRule = {
  id?: string;
  notificationCode?: string | null;
  notificationRuleCode?: string;
  ruleCode?: string;
  code?: string;
  /** Human-readable trigger, e.g. "Order Confirmation". */
  trigger?: string | null;
  /** Event path that fires the rule, e.g. `/api/v1/orders`. */
  action?: string;
  actionEndpoint?: string;
  /** HTTP method that fires the rule. */
  httpMethod?: string;
  triggerMethod?: string;
  title?: string;
  header?: string;
  subtext?: string;
  description?: string;
  /** `before` or `after` the triggering event. */
  timing?: string | null;
  scheduleDelay?: number | string;
  scheduleUnit?: string;
  iconUrl?: string | null;
  targetStatus?: string | null;
  category?: string | null;
  /** False for one-time date/time broadcasts. */
  isRepeatable?: boolean;
  mode?: string | null;
  /** 0–6 Sunday–Saturday for weekly schedules. */
  weekday?: number | string | null;
  dayOfWeek?: number | string | null;
  /** ISO datetime when the one-time broadcast should send. */
  scheduledFor?: string | null;
  isSent?: boolean;
  /** ISO datetime of the most recent send. Live API field: `lastSentAt`. */
  lastSentAt?: string | null;
  last_sent_at?: string | null;
  sentAt?: string | null;
  sent_at?: string | null;
  scheduledNotificationId?: string | null;
  appDialogVisible?: boolean | string | null;
  app_dialog_visible?: boolean | string | null;
  appDialogHeadline?: string | null;
  app_dialog_headline?: string | null;
  appDialogBody?: string | null;
  app_dialog_body?: string | null;
  appDialogCoverUrl?: string | null;
  app_dialog_cover_url?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type LoginResponse = {
  token: string;
  user?: ApiUser;
};

/** Normalized list page from any paginated API endpoint. */
export type PaginatedResult<T> = {
  items: T[];
  total: number;
  page: number;
  limit: number;
};

export type PaginatedUsers = {
  users?: ApiUser[];
  items?: ApiUser[];
  data?: ApiUser[];
  total?: number;
  page?: number;
  limit?: number;
};
