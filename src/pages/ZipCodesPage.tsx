import { useCallback, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";

import { Header } from "@/components/layout/AdminHeader";
import { AppLoader } from "@/components/ui/AppLoader";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormField } from "@/components/ui/FormField";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { ScrollTable } from "@/components/ui/ScrollTable";
import { SearchField } from "@/components/ui/SearchField";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { DEFAULT_PAGE_LIMIT } from "@/constants/pagination";
import { PINNED_HEADER, TABLE_HEADER } from "@/constants/table";
import { useRolesUsers } from "@/context/RolesUsersContext";
import {
  useAbortableEffect,
  useApiFeedback,
  useDebouncedValue,
  useDocumentTitle,
} from "@/hooks";
import { getSessionPermissionNames } from "@/lib/auth";
import {
  deliveryDaysApi,
  isApiConfigured,
  zipCodesApi,
  type ApiDeliveryDay,
  type ApiZipCode,
} from "@/lib/api";
import { cn } from "@/utils/cn";
import { grantsAnyApiPermission } from "@/utils/rolePermissions";

/** Matches POST/DELETE /zip-codes admin guard on the API. */
const ZIP_CODE_MANAGE_PERMISSIONS = [
  "manage:zip_codes",
  "manage:orders",
  "manage:users",
];

const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

const WEEKDAY_OPTIONS = WEEKDAYS.map((day) => ({
  value: day,
  label: day.charAt(0).toUpperCase() + day.slice(1),
}));

const GRID =
  "grid grid-cols-[minmax(100px,0.7fr)_minmax(120px,1fr)_minmax(90px,0.6fr)_minmax(140px,1fr)_48px] items-center gap-x-4";

const BODY =
  "min-w-0 truncate text-[13px] leading-[18px] font-medium text-[#111118]";
const LINK_BLUE = "#3B82F6";

function parseZipCodesInput(raw: string): string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const code = part.trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    codes.push(code);
  }
  return codes;
}

function displayCity(row: ApiZipCode) {
  return row.city?.trim() || "—";
}

function displayState(row: ApiZipCode) {
  return row.state?.trim() || "—";
}

function titleCase(value?: string | null) {
  const trimmed = value?.trim();
  if (!trimmed) return "—";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

function formatDeadline(day: ApiDeliveryDay) {
  const hour = day.deadlineHour ?? 21;
  const minute = String(day.deadlineMinute ?? 0).padStart(2, "0");
  const suffix = hour >= 12 ? "PM" : "AM";
  const hour12 = ((hour + 11) % 12) + 1;
  return `${titleCase(day.deadlineWeekday)} ${hour12}:${minute} ${suffix}`;
}

export default function ZipCodesPage() {
  useDocumentTitle("Zip code");
  const { sessionPermissions } = useRolesUsers();
  const canManageZipCodes =
    sessionPermissions.zipCodesCreate ||
    sessionPermissions.zipCodesDelete ||
    grantsAnyApiPermission(
      getSessionPermissionNames(),
      ZIP_CODE_MANAGE_PERMISSIONS,
    );
  const canCreate = canManageZipCodes;
  const canDelete = canManageZipCodes;

  const apiConfigured = isApiConfigured();
  const { notifyApiError, showSuccess } = useApiFeedback();

  const [rows, setRows] = useState<ApiZipCode[]>([]);
  const [deliveryDays, setDeliveryDays] = useState<ApiDeliveryDay[]>([]);
  const [loading, setLoading] = useState(apiConfigured);
  const [query, setQuery] = useState("");
  const [dayFilter, setDayFilter] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_LIMIT);
  const [total, setTotal] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [zipInput, setZipInput] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [zipDeliveryDay, setZipDeliveryDay] = useState("");
  const [formError, setFormError] = useState<string | undefined>();

  const [dayModalOpen, setDayModalOpen] = useState(false);
  const [editingDay, setEditingDay] = useState<ApiDeliveryDay | null>(null);
  const [dayWeekday, setDayWeekday] = useState("wednesday");
  const [deadlineWeekday, setDeadlineWeekday] = useState("sunday");
  const [deadlineHour, setDeadlineHour] = useState("21");
  const [deadlineMinute, setDeadlineMinute] = useState("0");
  const [dayZipInput, setDayZipInput] = useState("");
  const [daySaving, setDaySaving] = useState(false);
  const [dayFormError, setDayFormError] = useState<string | undefined>();

  const [pendingDelete, setPendingDelete] = useState<ApiZipCode | null>(null);
  const [pendingDayDelete, setPendingDayDelete] =
    useState<ApiDeliveryDay | null>(null);

  const loadDeliveryDays = useCallback(async () => {
    if (!apiConfigured) {
      setDeliveryDays([]);
      return;
    }
    try {
      const days = await deliveryDaysApi.list();
      setDeliveryDays(days);
    } catch {
      setDeliveryDays([]);
    }
  }, [apiConfigured]);

  const loadRows = useCallback(
    async (signal: AbortSignal) => {
      if (!apiConfigured) {
        setRows([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [result] = await Promise.all([
          zipCodesApi.listPage({
            page,
            limit: pageSize,
            search: debouncedQuery || undefined,
            signal,
          }),
          loadDeliveryDays(),
        ]);
        if (signal.aborted) return;
        setRows(result.items);
        setTotal(result.total);
      } catch (error) {
        if (signal.aborted) return;
        notifyApiError(error, "Failed to load zip codes.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [
      apiConfigured,
      debouncedQuery,
      loadDeliveryDays,
      notifyApiError,
      page,
      pageSize,
    ],
  );

  const [searchForPage, setSearchForPage] = useState(debouncedQuery);
  if (debouncedQuery !== searchForPage) {
    setSearchForPage(debouncedQuery);
    setPage(1);
  }

  useAbortableEffect(
    (signal) => {
      void loadRows(signal);
    },
    [loadRows],
  );

  const visibleRows = useMemo(() => {
    if (!dayFilter) return rows;
    return rows.filter(
      (row) => (row.deliveryDay || "").toLowerCase() === dayFilter,
    );
  }, [dayFilter, rows]);

  const dayOptions = useMemo(
    () => [
      { value: "", label: "Unassigned" },
      ...deliveryDays.map((day) => ({
        value: day.weekday,
        label: titleCase(day.weekday),
      })),
    ],
    [deliveryDays],
  );

  function openCreate() {
    setZipInput("");
    setCity("");
    setState("");
    setZipDeliveryDay(deliveryDays[0]?.weekday ?? "");
    setFormError(undefined);
    setModalOpen(true);
  }

  function closeModal() {
    if (saving) return;
    setModalOpen(false);
    setFormError(undefined);
  }

  function openDayModal(day?: ApiDeliveryDay) {
    setEditingDay(day ?? null);
    setDayWeekday(day?.weekday || "wednesday");
    setDeadlineWeekday(day?.deadlineWeekday || "sunday");
    setDeadlineHour(String(day?.deadlineHour ?? 21));
    setDeadlineMinute(String(day?.deadlineMinute ?? 0));
    setDayZipInput((day?.zipCodes ?? []).join("\n"));
    setDayFormError(undefined);
    setDayModalOpen(true);
  }

  async function saveZipCodes() {
    const codes = parseZipCodesInput(zipInput);
    if (!codes.length) {
      setFormError("Enter at least one zip code.");
      return;
    }
    if (!apiConfigured) {
      setFormError("API is not configured.");
      return;
    }

    setSaving(true);
    setFormError(undefined);
    try {
      const cityValue = city.trim() || null;
      const stateValue = state.trim() || null;
      const payload =
        codes.length === 1
          ? {
              zipCode: codes[0],
              city: cityValue,
              state: stateValue,
              deliveryDay: zipDeliveryDay || null,
            }
          : {
              zipCodes: codes,
              city: cityValue,
              state: stateValue,
              deliveryDay: zipDeliveryDay || null,
            };

      await zipCodesApi.create(payload);
      showSuccess(
        codes.length === 1
          ? "Zip code added."
          : `${codes.length} zip codes added.`,
      );
      setModalOpen(false);
      setZipInput("");
      setCity("");
      setState("");
      const result = await zipCodesApi.listPage({
        page: 1,
        limit: pageSize,
        search: debouncedQuery || undefined,
      });
      setPage(1);
      setRows(result.items);
      setTotal(result.total);
      await loadDeliveryDays();
    } catch (error) {
      notifyApiError(error, "Failed to add zip code.");
    } finally {
      setSaving(false);
    }
  }

  async function saveDeliveryDay() {
    if (!apiConfigured) {
      setDayFormError("API is not configured.");
      return;
    }
    const hour = Number(deadlineHour);
    const minute = Number(deadlineMinute);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      setDayFormError("Deadline hour must be between 0 and 23.");
      return;
    }
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
      setDayFormError("Deadline minute must be between 0 and 59.");
      return;
    }

    setDaySaving(true);
    setDayFormError(undefined);
    try {
      const zipCodes = parseZipCodesInput(dayZipInput);
      const payload = {
        weekday: dayWeekday,
        deadlineWeekday,
        deadlineHour: hour,
        deadlineMinute: minute,
        zipCodes,
      };
      if (editingDay) {
        await deliveryDaysApi.update(editingDay.id, payload);
        showSuccess("Delivery day updated.");
      } else {
        await deliveryDaysApi.create(payload);
        showSuccess("Delivery day added.");
      }
      setDayModalOpen(false);
      await loadDeliveryDays();
      const result = await zipCodesApi.listPage({
        page,
        limit: pageSize,
        search: debouncedQuery || undefined,
      });
      setRows(result.items);
      setTotal(result.total);
    } catch (error) {
      notifyApiError(error, "Failed to save delivery day.");
    } finally {
      setDaySaving(false);
    }
  }

  async function changeZipDeliveryDay(row: ApiZipCode, weekday: string) {
    const key = row.id || row.zipCode;
    if (!key) return;
    try {
      await zipCodesApi.update(key, { deliveryDay: weekday || null });
      setRows((current) =>
        current.map((item) =>
          item.id === row.id || item.zipCode === row.zipCode
            ? { ...item, deliveryDay: weekday ? titleCase(weekday) : null }
            : item,
        ),
      );
      await loadDeliveryDays();
    } catch (error) {
      notifyApiError(error, "Failed to assign delivery day.");
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const target = pendingDelete;
    const key = target.id || target.zipCode;
    if (!key)
      throw new Error("This zip code is not linked to a server record.");

    await zipCodesApi.remove(key);
    showSuccess("Zip code deleted.");
    const result = await zipCodesApi.listPage({
      page,
      limit: pageSize,
      search: debouncedQuery || undefined,
    });
    if (result.items.length === 0 && page > 1) {
      setPage(page - 1);
      return;
    }
    setRows(result.items);
    setTotal(result.total);
    await loadDeliveryDays();
  }

  async function confirmDayDelete() {
    if (!pendingDayDelete) return;
    await deliveryDaysApi.remove(pendingDayDelete.id);
    showSuccess("Delivery day deleted.");
    setPendingDayDelete(null);
    await loadDeliveryDays();
    const result = await zipCodesApi.listPage({
      page,
      limit: pageSize,
      search: debouncedQuery || undefined,
    });
    setRows(result.items);
    setTotal(result.total);
  }

  const parsedPreview = useMemo(() => parseZipCodesInput(zipInput), [zipInput]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Zip code"
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap">
            <SearchField
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search zip, city, state"
            />
            <Select
              value={dayFilter}
              onChange={setDayFilter}
              aria-label="Filter by delivery day"
              className="w-full sm:w-[180px]"
              options={[
                { value: "", label: "All delivery days" },
                ...deliveryDays.map((day) => ({
                  value: day.weekday,
                  label: titleCase(day.weekday),
                })),
              ]}
            />
            {canCreate ? (
              <>
                <Button variant="secondary" onClick={() => openDayModal()}>
                  <Plus size={14} />
                  Add Delivery Day
                </Button>
                <Button
                  variant="primary"
                  onClick={openCreate}
                  className="ml-auto"
                >
                  <Plus size={14} />
                  Add Zip Code
                </Button>
              </>
            ) : null}
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
        {deliveryDays.length ? (
          <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {deliveryDays.map((day) => (
              <div
                key={day.id}
                className="rounded-[12px] border border-[#00000014] bg-white px-4 py-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[14px] font-semibold text-[#111118]">
                      {titleCase(day.weekday)} delivery
                    </div>
                    <div className="mt-1 text-[12px] text-[#8A8A8A]">
                      Deadline: {formatDeadline(day)}
                    </div>
                  </div>
                  {canCreate ? (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        className="text-[13px] font-medium"
                        style={{ color: LINK_BLUE }}
                        onClick={() => openDayModal(day)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="text-[13px] font-medium text-[#DC2626]"
                        onClick={() => setPendingDayDelete(day)}
                      >
                        Delete
                      </button>
                    </div>
                  ) : null}
                </div>
                <div className="mt-2 text-[12px] leading-5 text-[#111118]">
                  {(day.zipCodes ?? []).length
                    ? (day.zipCodes ?? []).join(", ")
                    : "No zip codes assigned"}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {loading ? (
          <AppLoader variant="table" label="Loading zip codes" />
        ) : (
          <ScrollTable fill minWidth={720}>
            <div
              className={cn(
                GRID,
                TABLE_HEADER,
                PINNED_HEADER,
                "h-10 border-b border-[#00000014] px-4",
              )}
            >
              <div>Zip code</div>
              <div>City</div>
              <div>State</div>
              <div>Delivery day</div>
              <div aria-hidden />
            </div>

            {visibleRows.map((row, index) => {
              const isLast = index === visibleRows.length - 1;
              return (
                <div
                  key={row.id || row.zipCode}
                  className={cn(
                    GRID,
                    "px-4 py-3.5",
                    !isLast && "border-b border-[#00000014]",
                  )}
                >
                  <div className={BODY}>{row.zipCode}</div>
                  <div className={BODY}>{displayCity(row)}</div>
                  <div className={BODY}>{displayState(row)}</div>
                  {canCreate ? (
                    <Select
                      value={(row.deliveryDay || "").toLowerCase()}
                      onChange={(value) =>
                        void changeZipDeliveryDay(row, value)
                      }
                      options={dayOptions}
                      aria-label={`Delivery day for ${row.zipCode}`}
                      size="sm"
                    />
                  ) : (
                    <div className={BODY}>{titleCase(row.deliveryDay)}</div>
                  )}
                  {canDelete ? (
                    <button
                      type="button"
                      aria-label={`Delete zip code ${row.zipCode}`}
                      onClick={() => setPendingDelete(row)}
                      className="justify-self-end text-[13px] font-medium"
                      style={{ color: LINK_BLUE }}
                    >
                      <Trash2 size={16} />
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}

            {!visibleRows.length ? (
              <div className="px-4 py-12 text-center text-[13px] text-[#8A8A8A]">
                No zip codes found
              </div>
            ) : null}
          </ScrollTable>
        )}
        {!loading ? (
          <PaginationBar
            page={page}
            total={total}
            pageSize={pageSize}
            disabled={loading}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
            }}
          />
        ) : null}
      </div>

      <Modal
        open={modalOpen}
        title="Add Zip Code"
        onClose={closeModal}
        size="md"
        footer={
          <div className="flex w-full items-center justify-end gap-3">
            <Button variant="ghost" onClick={closeModal} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="dark"
              loading={saving}
              disabled={!parsedPreview.length}
              onClick={() => void saveZipCodes()}
            >
              {parsedPreview.length > 1
                ? `Add ${parsedPreview.length} Zip Codes`
                : "Add Zip Code"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <FormField
            label="Zip code"
            htmlFor="zip-codes-input"
            required
            error={formError}
            helper="Enter one zip code, or multiple separated by commas or new lines."
          >
            <Textarea
              id="zip-codes-input"
              value={zipInput}
              onChange={(event) => {
                setZipInput(event.target.value);
                if (formError) setFormError(undefined);
              }}
              rows={4}
              placeholder={"90210\n10001\n94107"}
              aria-invalid={Boolean(formError)}
            />
          </FormField>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="City" htmlFor="zip-city">
              <Input
                id="zip-city"
                value={city}
                onChange={(event) => setCity(event.target.value)}
                placeholder="Optional"
              />
            </FormField>
            <FormField label="State" htmlFor="zip-state">
              <Input
                id="zip-state"
                value={state}
                onChange={(event) => setState(event.target.value)}
                placeholder="Optional"
              />
            </FormField>
          </div>
          <FormField label="Delivery day" htmlFor="zip-delivery-day">
            <Select
              value={zipDeliveryDay}
              onChange={setZipDeliveryDay}
              options={dayOptions}
              aria-label="Delivery day"
            />
          </FormField>
        </div>
      </Modal>

      <Modal
        open={dayModalOpen}
        title={editingDay ? "Edit Delivery Day" : "Add Delivery Day"}
        onClose={() => {
          if (!daySaving) setDayModalOpen(false);
        }}
        size="md"
        footer={
          <div className="flex w-full items-center justify-end gap-3">
            <Button
              variant="ghost"
              onClick={() => setDayModalOpen(false)}
              disabled={daySaving}
            >
              Cancel
            </Button>
            <Button
              variant="dark"
              loading={daySaving}
              onClick={() => void saveDeliveryDay()}
            >
              Save Delivery Day
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <FormField label="Delivery day" error={dayFormError}>
            <Select
              value={dayWeekday}
              onChange={setDayWeekday}
              options={WEEKDAY_OPTIONS}
              aria-label="Delivery weekday"
              disabled={Boolean(editingDay)}
            />
          </FormField>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Deadline day">
              <Select
                value={deadlineWeekday}
                onChange={setDeadlineWeekday}
                options={WEEKDAY_OPTIONS}
                aria-label="Deadline weekday"
              />
            </FormField>
            <FormField label="Hour">
              <Input
                value={deadlineHour}
                onChange={(event) => setDeadlineHour(event.target.value)}
                inputMode="numeric"
              />
            </FormField>
            <FormField label="Minute">
              <Input
                value={deadlineMinute}
                onChange={(event) => setDeadlineMinute(event.target.value)}
                inputMode="numeric"
              />
            </FormField>
          </div>
          <FormField
            label="Zip codes"
            helper="Assign zip codes to this delivery day. Separate with commas or new lines."
          >
            <Textarea
              value={dayZipInput}
              onChange={(event) => setDayZipInput(event.target.value)}
              rows={5}
              placeholder={"22201\n22202"}
            />
          </FormField>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete zip code"
        message={
          pendingDelete
            ? `Remove delivery zip code ${pendingDelete.zipCode}? This cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        confirmVariant="danger"
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />

      <ConfirmDialog
        open={Boolean(pendingDayDelete)}
        title="Delete delivery day"
        message={
          pendingDayDelete
            ? `Remove ${titleCase(pendingDayDelete.weekday)} delivery? Assigned zip codes will become unassigned.`
            : ""
        }
        confirmLabel="Delete"
        confirmVariant="danger"
        onClose={() => setPendingDayDelete(null)}
        onConfirm={confirmDayDelete}
      />
    </div>
  );
}
