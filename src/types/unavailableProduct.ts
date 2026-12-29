/** Why a product was removed from the active cart or excluded at checkout. */
export type UnavailableReason = "product_off" | "out_of_stock";

export type UnavailableOrderItem = {
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  reason: UnavailableReason;
};

export type CartLineInput = {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
};

export type CartAvailabilityInput = {
  productId: string;
  isLive: boolean;
  /** Per-item admin setting. OFF keeps unrestricted ordering. */
  limitOrderQuantityToInventory: boolean;
  /** On-hand units when inventory limiting is enabled. */
  availableQuantity: number | null;
};

export type UnavailableCartLine = {
  productId: string;
  name: string;
  requestedQuantity: number;
  reason: UnavailableReason;
};

export type CartRevalidationResult = {
  activeLines: CartLineInput[];
  unavailableLines: UnavailableCartLine[];
  notice: string | null;
};
