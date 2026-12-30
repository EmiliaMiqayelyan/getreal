export type InventoryEditReason = {
  at: string;
  by: string;
  reason: string;
};

const STORAGE_KEY = "getreal.inventoryEditReasons";

type StoredReasonMap = Record<string, InventoryEditReason[]>;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readText(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value))
      return String(value);
  }
  return "";
}

function readNestedName(value: unknown) {
  if (typeof value === "string" && value.trim()) return value.trim();
  const record = asRecord(value);
  if (!record) return "";
  return readText(record, ["name", "fullName", "displayName", "email"]);
}

export function parseInventoryEditReasons(
  value: unknown,
): InventoryEditReason[] {
  if (!Array.isArray(value)) return [];
  const reasons: InventoryEditReason[] = [];
  for (const entry of value) {
    const record = asRecord(entry);
    if (!record) continue;
    const reason = readText(record, [
      "reason",
      "purpose",
      "editPurpose",
      "editReason",
      "note",
      "notes",
    ]);
    if (!reason) continue;
    reasons.push({
      at:
        readText(record, [
          "at",
          "createdAt",
          "updatedAt",
          "editedAt",
          "date",
          "timestamp",
        ]) || new Date().toISOString(),
      by:
        readNestedName(record.by) ||
        readNestedName(record.user) ||
        readNestedName(record.editedBy) ||
        readText(record, ["byName", "userName", "editedByName", "actor"]) ||
        "—",
      reason,
    });
  }
  return reasons;
}

export function readInventoryEditReasons(row: object): InventoryEditReason[] {
  const record = row as Record<string, unknown>;
  return parseInventoryEditReasons(
    record.editReasons ??
      record.edit_reasons ??
      record.adjustments ??
      record.adjustmentHistory ??
      record.adjustment_history ??
      record.reasons ??
      record.history,
  );
}

export function formatEditReasonDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const day = date.getDate();
  const month = date.toLocaleDateString("en-US", { month: "short" });
  return `${day} ${month}, ${date.getFullYear()}`;
}

function readStoredMap(): StoredReasonMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    const record = asRecord(parsed);
    if (!record) return {};
    const map: StoredReasonMap = {};
    for (const [id, value] of Object.entries(record)) {
      const reasons = parseInventoryEditReasons(value);
      if (reasons.length) map[id] = reasons;
    }
    return map;
  } catch {
    return {};
  }
}

function writeStoredMap(map: StoredReasonMap) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota / private-mode failures; the in-memory lot still updates.
  }
}

export function readStoredInventoryEditReasons(recordId: string) {
  if (!recordId) return [];
  return readStoredMap()[recordId] ?? [];
}

export function appendStoredInventoryEditReason(
  recordId: string,
  entry: InventoryEditReason,
) {
  if (!recordId) return;
  const map = readStoredMap();
  map[recordId] = [...(map[recordId] ?? []), entry];
  writeStoredMap(map);
}

export function mergeInventoryEditReasons(
  ...groups: Array<InventoryEditReason[] | undefined>
) {
  const seen = new Set<string>();
  const merged: InventoryEditReason[] = [];
  for (const group of groups) {
    for (const entry of group ?? []) {
      const key = `${entry.at}|${entry.by}|${entry.reason}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(entry);
    }
  }
  return merged.sort(
    (left, right) => new Date(left.at).getTime() - new Date(right.at).getTime(),
  );
}
