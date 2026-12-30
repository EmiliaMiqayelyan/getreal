import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";

import { IdPill } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { AppLoader } from "@/components/ui/AppLoader";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import { useAppCatalog } from "@/context/AppCatalogContext";
import type {
  EditOrderDraft,
  ManualCatalogItem,
  ManualOrderDraft,
  PlacedOrderItem,
} from "@/types/distributorOrder";
import { formatUsd } from "@/utils/itemPricing";
import {
  getAddableManualItems,
  getManualCatalogForDistributor,
  productIdForManualLine,
} from "@/utils/manualOrder";

type EditLine = {
  key: string;
  id: string;
  sku: string;
  itemName: string;
  source: string;
  quantity: number;
  price: number;
  unit: string;
  sourcePer: "Unit" | "Case";
  productId?: string;
};

type EditDistributorOrderModalProps = {
  open: boolean;
  loading?: boolean;
  saving?: boolean;
  draft: EditOrderDraft | null;
  onClose: () => void;
  onSave: (draft: ManualOrderDraft) => void | Promise<void>;
  onCancelOrder: () => void | Promise<void>;
};

const money = formatUsd;

function priceLabel(line: EditLine) {
  const unit =
    line.sourcePer === "Case" ? "case" : line.unit.trim().toLowerCase() || "";
  return unit
    ? `Price: ${money(line.price)}/${unit}`
    : `Price: ${money(line.price)}`;
}

function catalogMatch(item: PlacedOrderItem, catalog: ManualCatalogItem[]) {
  return catalog.find(
    (entry) =>
      (item.sku &&
        item.sku !== "—" &&
        (entry.sku === item.sku || entry.id === item.sku)) ||
      entry.name.trim().toLowerCase() === item.itemName.trim().toLowerCase(),
  );
}

/** Stable identity for an order line: product id, then SKU, then name. */
function lineIdentity(line: {
  productId?: string;
  sku: string;
  itemName: string;
}) {
  if (line.productId) return `p:${line.productId}`;
  if (line.sku && line.sku !== "—") return `s:${line.sku}`;
  return `n:${line.itemName.trim().toLowerCase()}`;
}

/**
 * One line per product. A merged display row can hold the same product in
 * several member orders. Summing them keeps row keys unique and keeps
 * duplicate product ids out of the save payload.
 */
function linesFromDraft(
  draft: EditOrderDraft,
  catalog: ManualCatalogItem[],
): EditLine[] {
  const merged = new Map<string, EditLine>();
  for (const item of draft.items) {
    if (!(item.quantity > 0)) continue;
    const key = lineIdentity(item);
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += item.quantity;
      continue;
    }
    const match = catalogMatch(item, catalog);
    merged.set(key, {
      key,
      id: match?.id || item.productId || item.sku || key,
      sku: match?.sku || item.sku,
      itemName: item.itemName,
      source: item.source || match?.source || "Unassigned source",
      quantity: item.quantity,
      price: item.price || match?.price || 0,
      unit: match?.unit || item.unit,
      sourcePer: match?.sourcePer || "Unit",
      productId: item.productId,
    });
  }
  return Array.from(merged.values());
}

function linesSignature(lines: EditLine[]) {
  return lines
    .map((line) => `${line.key}:${line.quantity}`)
    .sort()
    .join("|");
}

function QtyStepper({
  value,
  label,
  disabled,
  onChange,
}: {
  value: number;
  label: string;
  disabled?: boolean;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={disabled || value <= 1}
        onClick={() => onChange(Math.max(1, value - 1))}
        className="flex size-7 items-center justify-center rounded-full bg-[#E8EEE9] text-[#111118] hover:bg-[#DDE6DF] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Minus className="size-3.5" strokeWidth={2.5} />
      </button>
      <span
        aria-live="polite"
        className="min-w-[1.5rem] text-center text-[14px] font-medium text-[#111118] tabular-nums"
      >
        {value}
      </span>
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={disabled}
        onClick={() => onChange(value + 1)}
        className="flex size-7 items-center justify-center rounded-full bg-[#E8EEE9] text-[#111118] hover:bg-[#DDE6DF] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus className="size-3.5" strokeWidth={2.5} />
      </button>
    </div>
  );
}

export function EditDistributorOrderModal({
  open,
  loading = false,
  saving = false,
  draft,
  onClose,
  onSave,
  onCancelOrder,
}: EditDistributorOrderModalProps) {
  const { distributors, items, sources, products } = useAppCatalog();
  const [lines, setLines] = useState<EditLine[]>([]);
  const [addValue, setAddValue] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const initialSignature = useRef("");
  const touched = useRef(false);
  const loadedDraftKey = useRef("");

  const distributorName = draft?.distributor ?? "";
  const catalog = useMemo(
    () =>
      distributorName
        ? getManualCatalogForDistributor(
            distributorName,
            items,
            sources,
            distributors,
          )
        : [],
    [distributorName, distributors, items, sources],
  );
  const draftKey = draft
    ? `${draft.distributor}|${draft.items
        .map(
          (item) =>
            `${item.productId ?? ""}:${item.sku}:${item.itemName}:${item.quantity}`,
        )
        .join(",")}`
    : "";

  useEffect(() => {
    if (!open || !draft) {
      setLines([]);
      setAddValue("");
      setConfirmCancel(false);
      setConfirmDiscard(false);
      initialSignature.current = "";
      touched.current = false;
      loadedDraftKey.current = "";
      return;
    }
    // A late catalog refresh only fills in prices and units. It must not
    // wipe changes the user already made. New order lines always reload.
    if (touched.current && loadedDraftKey.current === draftKey) return;
    loadedDraftKey.current = draftKey;
    touched.current = false;
    const next = linesFromDraft(draft, catalog);
    initialSignature.current = linesSignature(next);
    setLines(next);
    setAddValue("");
    // Reset only when the modal opens or the loaded order lines change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, draftKey, open]);

  const dirty = linesSignature(lines) !== initialSignature.current;

  const grouped = useMemo(() => {
    const map = new Map<string, EditLine[]>();
    for (const line of lines) {
      const source = line.source || "Unassigned source";
      if (!map.has(source)) map.set(source, []);
      map.get(source)!.push(line);
    }
    return Array.from(map.entries());
  }, [lines]);

  const total = useMemo(
    () => lines.reduce((sum, line) => sum + line.price * line.quantity, 0),
    [lines],
  );

  const addable = useMemo(() => {
    if (!draft) return [];
    const visible = lines.map((line) => ({
      id: line.id,
      sku: line.sku,
      name: line.itemName,
      distributor: draft.distributor,
      source: line.source,
      inStock: 0,
      price: line.price,
      unit: line.unit,
      sourcePer: line.sourcePer,
      piecesPerCase: 0,
      quantity: line.quantity,
    }));
    return getAddableManualItems(
      draft.distributor,
      visible,
      items,
      sources,
      distributors,
    );
  }, [distributors, draft, items, lines, sources]);

  function edit(update: (current: EditLine[]) => EditLine[]) {
    touched.current = true;
    setLines(update);
  }

  function setQty(key: string, quantity: number) {
    edit((current) =>
      current.map((line) =>
        line.key === key ? { ...line, quantity: Math.max(1, quantity) } : line,
      ),
    );
  }

  function removeLine(key: string) {
    edit((current) => current.filter((line) => line.key !== key));
  }

  function addItem(id: string) {
    const item = addable.find((entry) => entry.id === id);
    if (!item) return;
    const productId = productIdForManualLine(
      { ...item, quantity: 1 },
      products,
      items,
      draft?.items ?? [],
    );
    const key = lineIdentity({
      productId,
      sku: item.sku,
      itemName: item.name,
    });
    edit((current) => {
      const existing = current.find((line) => line.key === key);
      if (existing) {
        return current.map((line) =>
          line.key === key ? { ...line, quantity: line.quantity + 1 } : line,
        );
      }
      return [
        ...current,
        {
          key,
          id: item.id,
          sku: item.sku,
          itemName: item.name,
          source: item.source,
          quantity: 1,
          price: item.price,
          unit: item.unit,
          sourcePer: item.sourcePer,
          productId,
        },
      ];
    });
    setAddValue("");
  }

  function requestClose() {
    if (saving) return;
    if (dirty && !loading) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  async function save() {
    if (!draft || lines.length === 0 || !dirty || saving) return;
    await onSave({
      distributor: draft.distributor,
      deliveryDate: draft.deliveryDateId || "",
      deliveryDateIso: draft.deliveryDateIso,
      totalPrice: total,
      items: lines.map((line) => ({
        sku: line.sku,
        itemName: line.itemName,
        source: line.source,
        quantity: line.quantity,
        price: line.price,
        unit: line.unit,
        productId: line.productId,
      })),
    });
  }

  return (
    <>
      <Modal
        open={open}
        title="Edit Order"
        onClose={requestClose}
        size="xl"
        footer={
          <div className="flex w-full flex-1 items-center justify-between gap-3">
            <button
              type="button"
              className="text-[14px] font-medium text-[#E25B5B] hover:underline disabled:opacity-40"
              disabled={saving || loading}
              onClick={() => setConfirmCancel(true)}
            >
              Cancel Order
            </button>
            <div className="flex items-center gap-4">
              <button
                type="button"
                className="text-[14px] font-medium text-[#8A8A8A] hover:text-[#111118] disabled:opacity-40"
                disabled={saving}
                onClick={requestClose}
              >
                Cancel
              </button>
              <Button
                variant="dark"
                loading={saving}
                disabled={loading || lines.length === 0 || !dirty}
                onClick={() => void save()}
              >
                Save Changes
              </Button>
            </div>
          </div>
        }
      >
        {loading || !draft ? (
          <AppLoader
            variant="section"
            label="Loading order"
            className="min-h-[220px] bg-transparent"
          />
        ) : (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
              <h3 className="text-[20px] font-semibold tracking-tight text-[#111118]">
                {draft.distributor}
              </h3>
              <div className="shrink-0 text-[18px] font-semibold text-[#111118]">
                Total: {money(total)}
              </div>
            </div>

            {grouped.map(([source, sourceLines]) => (
              <section key={source}>
                <h4 className="mb-2 text-[15px] font-semibold text-[#111118]">
                  {source}
                </h4>
                <div>
                  {sourceLines.map((line) => (
                    <div
                      key={line.key}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#00000014] py-3 last:border-b-0"
                    >
                      <IdPill>{line.sku}</IdPill>
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#111118]">
                        {line.itemName}
                      </span>
                      <span className="shrink-0 text-[13px] whitespace-nowrap text-[#8A8A8A]">
                        {priceLabel(line)}
                      </span>
                      <QtyStepper
                        value={line.quantity}
                        label={line.itemName}
                        disabled={saving}
                        onChange={(quantity) => setQty(line.key, quantity)}
                      />
                      <span className="w-[100px] shrink-0 text-right text-[13px] font-medium whitespace-nowrap text-[#111118]">
                        Total: {money(line.price * line.quantity)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${line.itemName}`}
                        disabled={saving}
                        className="shrink-0 text-[13px] font-medium text-[#E25B5B] hover:underline disabled:opacity-40"
                        onClick={() => removeLine(line.key)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ))}

            {lines.length === 0 ? (
              <p className="rounded-[10px] border border-dashed border-[#00000024] px-4 py-6 text-center text-[13px] text-[#8A8A8A]">
                Every item has been removed. Add an item to keep this order, or
                use Cancel Order to cancel it.
              </p>
            ) : null}

            <Select
              value={addValue}
              onChange={addItem}
              placeholder="Add Item"
              aria-label="Add Item"
              disabled={saving || addable.length === 0}
              options={[
                { value: "", label: "Add Item" },
                ...addable.map((item) => ({
                  value: item.id,
                  label: `${item.name} · ${item.source}`,
                })),
              ]}
            />
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel Order"
        message={`Cancel the ${draft?.distributor ?? "distributor"} order? It will be removed from In Progress and cannot be edited again.`}
        confirmLabel="Cancel Order"
        cancelLabel="Keep Order"
        confirmVariant="danger"
        onClose={() => setConfirmCancel(false)}
        onConfirm={onCancelOrder}
      />

      <ConfirmDialog
        open={confirmDiscard}
        title="Discard Changes"
        message="You have unsaved changes to this order. Discard them?"
        confirmLabel="Discard"
        cancelLabel="Keep Editing"
        confirmVariant="danger"
        onClose={() => setConfirmDiscard(false)}
        onConfirm={onClose}
      />
    </>
  );
}
