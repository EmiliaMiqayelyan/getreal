export type SupplierOption = {
  distributor: string;
  /** Distributor UUID from aggregate demand, used by POST /orders. */
  distributorId?: string;
  source: string;
  price: number;
  unit: string;
  qtyPerUnit: number;
  /** Catalog sourcing. Case lines show case price and pieces beside stock. */
  sourcePer?: "Unit" | "Case";
  /** Pieces in one case when `sourcePer` is Case. */
  piecesPerCase?: number;
};

export type OrderListItem = {
  id: string;
  itemName: string;
  category: string;
  custOrderTotal: number;
  inStock: number | null;
  qtyReceiving: number;
  dateReceivingBy: string;
  suggestedQty: number;
  options: SupplierOption[];
  /** Item / product code carried onto the invoice. */
  sku?: string;
  /** Catalog item UUID, used to match on-hand inventory. */
  catalogItemId?: string;
  /**
   * Product-for-sale id to send as `productId` on POST /orders.
   * INTEGRATION: prefer the server UUID (`recordId`) over the display code.
   */
  productId?: string;
};

export type WorkingOrderRow = OrderListItem & {
  quantity: number;
};

export type ReviewLine = {
  itemName: string;
  source: string;
  quantity: number;
  price: number;
  unit: string;
  lineTotal: number;
  sku?: string;
  productId?: string;
};

export type ReviewGroup = {
  distributor: string;
  /** UUID for POST /orders. Falls back to the distributors catalog when absent. */
  distributorId?: string;
  /** Source this section is ordered from. Order Now submits this source only. */
  source: string;
  /** UUID returned by POST /orders. Cancel sends this to PATCH /orders/:id/status. */
  orderId?: string;
  email: string;
  items: ReviewLine[];
  itemCount: number;
  totalPrice: number;
};

export type PlacedOrderItem = {
  sku: string;
  itemName: string;
  source: string;
  quantity: number;
  price: number;
  unit: string;
  /** Sellable product UUID for PATCH /orders/:id. */
  productId?: string;
};

export type PlacedOrder = {
  id: string;
  /** UUID for GET /orders/:id. */
  recordId?: string;
  deliveryId: string;
  /**
   * All delivery IDs when several API orders are shown as one row
   * (same distributor + order time).
   */
  deliveryIds?: string[];
  /** Member order ids for a merged display row. */
  memberIds?: string[];
  distributor: string;
  orderDate: string;
  deliveryDate: string;
  /** Local calendar day (`YYYY-MM-DD`) used by the date chips and list filter. */
  deliveryDateId?: string;
  /** Full ISO datetime used when editing delivery date and time. */
  deliveryDateIso?: string;
  /** API status. In Progress orders stay editable until receiving validates them. */
  status?: string;
  /** Set when Distributor Receiving validates the order. */
  validatedAt?: string | null;
  totalPrice: number;
  items: PlacedOrderItem[];
};

export type DeliveredOrderStatus = "Delivered" | "Partial";

export type DeliveredOrder = PlacedOrder & {
  week: string;
  day: string;
  zipCode: string;
  status: DeliveredOrderStatus;
  sortTimestamp: number;
};

export type DeliveryChip = {
  id: string;
  label: string;
  count: number;
};

export type PreviewRow = {
  id: string;
  itemName: string;
  custOrderTotal: number;
  inStock: number | null;
  qtyReceiving: number;
  dateReceivingBy: string;
  /** Case price in dollars when this line is sourced by the case. */
  casePrice?: number;
  /** Pieces in one case when this line is sourced by the case. */
  piecesPerCase?: number;
};

export type ManualCatalogItem = {
  id: string;
  sku: string;
  name: string;
  distributor: string;
  source: string;
  inStock: number;
  price: number;
  unit: string;
  sourcePer: "Unit" | "Case";
  /** Pieces in one case. Meaningful when `sourcePer` is Case. */
  piecesPerCase: number;
};

export type ManualLine = ManualCatalogItem & {
  quantity: number;
};

/** Payload passed from Create Manual Order before Delivery ID assignment. */
export type ManualOrderDraft = {
  distributor: string;
  /** Display label shown in the orders list. */
  deliveryDate: string;
  /** Full ISO datetime for POST /orders when available. */
  deliveryDateIso?: string;
  totalPrice: number;
  items: PlacedOrder["items"];
};

/** Prefill for editing a placed distributor order that has not been received. */
export type EditOrderDraft = {
  distributor: string;
  deliveryDateId?: string;
  deliveryDateIso?: string;
  items: PlacedOrder["items"];
};
