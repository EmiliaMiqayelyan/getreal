/**
 * One on-hand inventory lot the packer can fulfill an order line from.
 * API: a row from GET /inventory. `inventoryRecordId` is that record's id.
 */
export type PackingSourceOption = {
  inventoryRecordId: string;
  /** Public item code shown in the Item ID column. */
  itemId: string;
  distributor: string;
  source: string;
  /** Display expiration, e.g. Jul 30, 2026. */
  expDate: string;
  /** ISO date kept for the future packing payload. */
  expirationIso: string;
  /**
   * First count in the Distributor / Source menu.
   * Inventory quantity until the packing count is defined.
   */
  quantity: number | null;
  /**
   * Second count in that menu, beside `quantity`.
   * Null until that figure is defined.
   */
  available: number | null;
  /** Location name, e.g. Freezer 2. */
  location: string;
  /** Location place shown under the name on hover. */
  address: string;
};

/** Units the packer takes from one fridge. */
export type PackingPick = {
  inventoryRecordId: string;
  quantity: number;
};

export type PackingLine = {
  id: string;
  /** Catalog item id. API: order line productId. */
  catalogItemId: string;
  name: string;
  /** Subcategory used as the packing group title (Meat, Fruits, …). */
  category: string;
  qty: number;
  selected?: PackingSourceOption;
  /**
   * Fridge split for this line. Empty until the packer allocates.
   * A selected lot with no picks still means the whole quantity comes from that lot.
   */
  picks?: PackingPick[];
  /** Legacy per-line cooler; order-level `PackingOrder.coolerIds` is used in the UI. */
  coolerIds: string[];
  packed: boolean;
  options: PackingSourceOption[];
};

/** Customer order as the Cooler Packing list and detail screens see it. */
export type PackingOrder = {
  id: string;
  /** API order UUID. Absent on the local seed. */
  recordId?: string;
  customer: string;
  code: string;
  itemCount: number;
  /** Display label, e.g. Wed, Oct 7, 2026. */
  deliveryDate: string;
  deliveryDateId: string;
  /** Server order status, e.g. `requested` or `packing`. */
  status?: string;
  /** Set when the packer starts packing. Written by Cooler Packing only. */
  packingStartedAt?: string;
  /** Cooler Ready timestamp. Written by Cooler Packing only. */
  packedAt?: string;
  /** Loaded timestamp. Written by the loading action only. */
  loadedAt?: string;
  /** Set once Packer Manager has assigned this order. */
  packerId?: string;
  packerName?: string;
  coolerIds: string[];
  /** Optional packer notes for the order. */
  packingNotes?: string;
  /** Unpacked take quantities saved before Cooler Ready. */
  packingDraft?: {
    items: {
      productId: string;
      picks: PackingPick[];
    }[];
  };
  items: PackingLine[];
};

/** Cooler choice. API: GET /coolers. Mock id and label are the public cooler code. */
export type PackingCoolerOption = {
  id: string;
  label: string;
};

/**
 * Cross-module packing state keyed by customer order code (e.g. ORD-U003-01).
 * Packer Manager writes assignment; Cooler Packing writes timestamps.
 */
export type PackingHandoffUpdate = {
  orderCode: string;
  /** Null clears a previous Packer Manager assignment. */
  packerId?: string | null;
  packerName: string;
  /** Set when packer starts packing (Cooler Packing Start Packing). */
  packingStartedAt?: string;
  /** Set when Cooler Ready completes — also mirrored as packedAt. */
  coolerReadyAt?: string;
  /** Alias of coolerReadyAt for Customer Orders timeline. */
  packedAt?: string;
  loadedAt?: string;
  coolerIds: string[];
  packingNotes?: string;
  items?: PackingLine[];
};
