import type {
  CartAvailabilityInput,
  CartLineInput,
  CartRevalidationResult,
  UnavailableCartLine,
  UnavailableReason,
} from "@/types/unavailableProduct";
import { clampCustomerOrderQuantity } from "@/utils/inventoryOrderLimit";

export const UNAVAILABLE_COPY = {
  product_off: "This item is no longer available.",
  out_of_stock: "This item is currently out of stock.",
  cart_notice:
    "An item in your cart is no longer available. Please review your cart and choose an alternative.",
  cart_notice_stock:
    "An item in your cart is out of stock. Please review your cart and choose an alternative.",
} as const;

export const PUSH_UNAVAILABLE_COPY = {
  product_off: {
    title: "Product No Longer Available",
    body: "An item in your cart is no longer available and has been removed from your order. Please review your cart.",
  },
  out_of_stock: {
    title: "Product Out of Stock",
    body: "An item in your cart is currently out of stock. Please review your cart and select an alternative product.",
  },
} as const;

export function unavailableReasonLabel(reason: UnavailableReason) {
  return UNAVAILABLE_COPY[reason];
}

export function normalizeUnavailableReason(
  value: string | null | undefined,
): UnavailableReason {
  const key = value?.trim().toLowerCase() ?? "";
  if (
    key.includes("stock") ||
    key === "out_of_stock" ||
    key === "out-of-stock"
  ) {
    return "out_of_stock";
  }
  return "product_off";
}

function reasonForProduct(
  availability: CartAvailabilityInput | undefined,
): UnavailableReason | null {
  if (!availability) return "product_off";
  if (!availability.isLive) return "product_off";
  if (!availability.limitOrderQuantityToInventory) return null;
  const stock = availability.availableQuantity;
  if (stock == null) return null;
  if (stock <= 0) return "out_of_stock";
  return null;
}

/** Cart revalidation for customer web/mobile clients and API docs. */
export function revalidateCustomerCart(
  lines: CartLineInput[],
  catalog: Map<string, CartAvailabilityInput>,
): CartRevalidationResult {
  const activeLines: CartLineInput[] = [];
  const unavailableLines: UnavailableCartLine[] = [];

  for (const line of lines) {
    const availability = catalog.get(line.productId);
    const reason = reasonForProduct(availability);
    if (reason) {
      unavailableLines.push({
        productId: line.productId,
        name: line.name,
        requestedQuantity: line.quantity,
        reason,
      });
      continue;
    }

    const quantity = availability
      ? clampCustomerOrderQuantity(line.quantity, availability)
      : line.quantity;
    activeLines.push(
      quantity === line.quantity ? line : { ...line, quantity },
    );
  }

  let notice: string | null = null;
  if (unavailableLines.length) {
    const hasStockIssue = unavailableLines.some(
      (row) => row.reason === "out_of_stock",
    );
    notice = hasStockIssue
      ? UNAVAILABLE_COPY.cart_notice_stock
      : UNAVAILABLE_COPY.cart_notice;
  }

  return { activeLines, unavailableLines, notice };
}

export function cartCheckoutSubtotal(lines: CartLineInput[]) {
  return lines.reduce(
    (sum, line) => sum + line.quantity * line.unitPrice,
    0,
  );
}