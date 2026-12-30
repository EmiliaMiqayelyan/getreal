import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/Button";
import { FormField, INVALID_FIELD_BORDER } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { isApiConfigured, zipCodesApi } from "@/lib/api";
import type { AdminCustomer } from "@/types/admin";
import { cn } from "@/utils/cn";
import {
  customerFormFromRecord,
  hasCustomerFormErrors,
  validateCustomerForm,
  ZIP_CODE,
  type CustomerFormErrors,
  type CustomerFormValues,
} from "@/utils/customerForm";
import { formatPhoneValue } from "@/utils/format";

type EditCustomerModalProps = {
  open: boolean;
  customer: AdminCustomer | null;
  loading?: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave: (values: CustomerFormValues) => void | Promise<void>;
};

const EMPTY_CUSTOMER: AdminCustomer = {
  id: "",
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  shortLocation: "",
  fullAddress: "",
  orderQuantity: 0,
  lastOrderedDate: "",
  lifetimeTotal: 0,
  orders: [],
};

const FIELD_LABEL = "text-[12px] font-medium text-[#8A8A8A]";
const SECTION_TITLE = "text-[14px] font-semibold text-[#111118]";
const WEEKDAY_OPTIONS = [
  { value: "", label: "Use ZIP code day" },
  { value: "monday", label: "Monday" },
  { value: "tuesday", label: "Tuesday" },
  { value: "wednesday", label: "Wednesday" },
  { value: "thursday", label: "Thursday" },
  { value: "friday", label: "Friday" },
  { value: "saturday", label: "Saturday" },
  { value: "sunday", label: "Sunday" },
];

function titleCase(value?: string | null) {
  const text = value?.trim() ?? "";
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

type ZipDayLookup =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "found"; day: string }
  | { status: "unassigned" }
  | { status: "missing" };

/**
 * Delivery weekday for a ZIP. The saved ZIP uses the day the server already
 * returned; an edited ZIP is looked up in /zip-codes so the pill stays correct
 * before saving.
 */
function useZipDeliveryDay(
  zip: string,
  savedZip: string,
  savedDay: string | undefined,
  enabled: boolean,
): ZipDayLookup {
  const trimmed = zip.trim();
  const zip5 = ZIP_CODE.test(trimmed) ? trimmed.slice(0, 5) : "";
  const isSaved = Boolean(trimmed) && trimmed === savedZip.trim();
  const shouldFetch =
    enabled && isApiConfigured() && Boolean(zip5) && !(isSaved && savedDay);
  const debouncedZip = useDebouncedValue(shouldFetch ? zip5 : "", 350);
  const [result, setResult] = useState<{
    zip: string;
    lookup: ZipDayLookup;
  } | null>(null);

  useEffect(() => {
    if (!debouncedZip) return;
    const controller = new AbortController();
    void zipCodesApi
      .listPage({
        page: 1,
        limit: 20,
        search: debouncedZip,
        signal: controller.signal,
      })
      .then(({ items }) => {
        const match = items.find(
          (item) => item.zipCode?.trim().slice(0, 5) === debouncedZip,
        );
        const day = titleCase(match?.deliveryDay);
        // Older API builds omit `deliveryDay` on ZIP records entirely; only
        // call a ZIP "unassigned" when the server says so explicitly.
        const lookup: ZipDayLookup = !match
          ? { status: "missing" }
          : day
            ? { status: "found", day }
            : "deliveryDay" in match
              ? { status: "unassigned" }
              : { status: "idle" };
        setResult({ zip: debouncedZip, lookup });
      })
      .catch(() => {
        // Lookup is advisory; the server still validates the ZIP on save.
        if (!controller.signal.aborted) {
          setResult({ zip: debouncedZip, lookup: { status: "idle" } });
        }
      });
    return () => controller.abort();
  }, [debouncedZip]);

  if (isSaved && savedDay) {
    return { status: "found", day: titleCase(savedDay) };
  }
  if (!shouldFetch) return { status: "idle" };
  if (result && result.zip === zip5 && debouncedZip === zip5) {
    return result.lookup;
  }
  return { status: "loading" };
}

function DeliveryDatePill({
  lookup,
  override,
}: {
  lookup: ZipDayLookup;
  override: string;
}) {
  const base =
    "inline-flex h-[30px] items-center rounded-[6px] px-2.5 text-[12px] font-medium whitespace-nowrap";
  const overrideDay = titleCase(override);
  if (overrideDay) {
    return (
      <span className={cn(base, "bg-[#FFF0E8] text-[#F57850]")}>
        Delivery date: {overrideDay}
        <span className="ml-1 font-normal text-[#F57850]/80">(override)</span>
      </span>
    );
  }
  switch (lookup.status) {
    case "found":
      return (
        <span className={cn(base, "bg-[#FFF0E8] text-[#F57850]")}>
          Delivery date: {lookup.day}
        </span>
      );
    case "loading":
      return (
        <span className={cn(base, "bg-[#F3F3F1] text-[#8A8A8A]")}>
          Checking ZIP…
        </span>
      );
    case "unassigned":
      return (
        <span className={cn(base, "bg-[#F3F3F1] text-[#6B6B6B]")}>
          No delivery day set for this ZIP
        </span>
      );
    case "missing":
      return (
        <span className={cn(base, "bg-[#FDECEC] text-[#E25B5B]")}>
          ZIP is not in a delivery area
        </span>
      );
    default:
      return null;
  }
}

type AddressKeys = {
  street: "street" | "secondStreet";
  apt: "apt" | "secondApt";
  city: "city" | "secondCity";
  state: "state" | "secondState";
  zip: "zip" | "secondZip";
  override: "deliveryDayOverride" | "secondDeliveryDayOverride";
};

const PRIMARY_KEYS: AddressKeys = {
  street: "street",
  apt: "apt",
  city: "city",
  state: "state",
  zip: "zip",
  override: "deliveryDayOverride",
};

const SECOND_KEYS: AddressKeys = {
  street: "secondStreet",
  apt: "secondApt",
  city: "secondCity",
  state: "secondState",
  zip: "secondZip",
  override: "secondDeliveryDayOverride",
};

function AddressSection({
  idPrefix,
  title,
  keys,
  values,
  errors,
  lookup,
  overrideLabel,
  showOverride,
  unavailableNote,
  onChange,
}: {
  idPrefix: string;
  title: string;
  keys: AddressKeys;
  values: CustomerFormValues;
  errors: CustomerFormErrors;
  lookup: ZipDayLookup;
  overrideLabel: string;
  /** Hidden until the API stores delivery-day overrides. */
  showOverride: boolean;
  /** When set, the API cannot save this section yet: it is shown disabled. */
  unavailableNote?: string;
  onChange: (key: keyof CustomerFormValues, value: string) => void;
}) {
  const id = (key: string) => `${idPrefix}-${key}`;
  const streetError =
    keys.street === "secondStreet" ? errors.secondStreet : undefined;
  const stateError = errors[keys.state];
  const zipError = errors[keys.zip];

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className={SECTION_TITLE}>{title}</h3>
        {unavailableNote ? (
          <p className="text-[12px] text-[#8A8A8A]">{unavailableNote}</p>
        ) : null}
      </div>
      <fieldset
        disabled={Boolean(unavailableNote)}
        className="min-w-0 space-y-3 disabled:opacity-60"
      >
        <FormField
          label="Street Address"
          htmlFor={id("street")}
          labelClassName={FIELD_LABEL}
          error={streetError}
        >
          <Input
            id={id("street")}
            value={values[keys.street]}
            onChange={(event) => onChange(keys.street, event.target.value)}
            className={cn("w-full", streetError && INVALID_FIELD_BORDER)}
            autoComplete="off"
          />
        </FormField>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <FormField
            label="Apt / Unit"
            htmlFor={id("apt")}
            labelClassName={FIELD_LABEL}
          >
            <Input
              id={id("apt")}
              value={values[keys.apt]}
              onChange={(event) => onChange(keys.apt, event.target.value)}
              className="w-full"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="City"
            htmlFor={id("city")}
            labelClassName={FIELD_LABEL}
          >
            <Input
              id={id("city")}
              value={values[keys.city]}
              onChange={(event) => onChange(keys.city, event.target.value)}
              className="w-full"
              autoComplete="off"
            />
          </FormField>
          <FormField
            label="State"
            htmlFor={id("state")}
            labelClassName={FIELD_LABEL}
            error={stateError}
          >
            <Input
              id={id("state")}
              value={values[keys.state]}
              onChange={(event) =>
                onChange(keys.state, event.target.value.toUpperCase())
              }
              className={cn("w-full", stateError && INVALID_FIELD_BORDER)}
              maxLength={2}
              autoComplete="off"
            />
          </FormField>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <FormField
            label="ZIP"
            htmlFor={id("zip")}
            labelClassName={FIELD_LABEL}
            error={zipError}
          >
            <Input
              id={id("zip")}
              value={values[keys.zip]}
              onChange={(event) => onChange(keys.zip, event.target.value)}
              className={cn("w-full", zipError && INVALID_FIELD_BORDER)}
              inputMode="numeric"
              maxLength={10}
              autoComplete="off"
            />
          </FormField>
          {/* Sits beside the ZIP input, matching the design; no label row. */}
          <div
            className={cn(
              "flex items-start sm:pt-[22px]",
              !showOverride && "sm:col-span-2",
            )}
            aria-live="polite"
          >
            <DeliveryDatePill
              lookup={lookup}
              override={showOverride ? values[keys.override] : ""}
            />
          </div>
          {showOverride ? (
            <FormField label={overrideLabel} labelClassName={FIELD_LABEL}>
              <Select
                value={values[keys.override]}
                onChange={(value) => onChange(keys.override, value)}
                options={WEEKDAY_OPTIONS}
                aria-label={overrideLabel}
              />
            </FormField>
          ) : null}
        </div>
      </fieldset>
    </section>
  );
}

export function EditCustomerModal({
  open,
  customer,
  loading = false,
  saving = false,
  onClose,
  onSave,
}: EditCustomerModalProps) {
  const formId = useId();
  const [values, setValues] = useState<CustomerFormValues>(() =>
    customerFormFromRecord(customer ?? EMPTY_CUSTOMER),
  );
  const [errors, setErrors] = useState<CustomerFormErrors>({});
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (!open || !customer) {
      dirtyRef.current = false;
      return;
    }
    if (dirtyRef.current) return;
    setValues(customerFormFromRecord(customer));
    setErrors({});
  }, [customer, open]);

  const primaryLookup = useZipDeliveryDay(
    values.zip,
    customer?.zip ?? "",
    customer?.deliveryDay,
    open,
  );
  // Older API builds drop these keys on save; keep the UI ready but locked.
  const secondSupported = customer?.supportsSecondAddress !== false;
  const overrideSupported = customer?.supportsDeliveryDayOverride !== false;
  const secondLookup = useZipDeliveryDay(
    values.secondZip,
    customer?.secondZip ?? "",
    customer?.secondDeliveryDay,
    open && secondSupported,
  );

  function update(key: keyof CustomerFormValues, value: string) {
    dirtyRef.current = true;
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      const next: CustomerFormErrors = {
        ...current,
        [key as keyof CustomerFormErrors]: undefined,
      };
      // Any second-address edit may resolve the "partial address" errors.
      if (key.startsWith("second")) {
        next.secondStreet = undefined;
        if (current.secondZip?.startsWith("Add")) next.secondZip = undefined;
      }
      return next;
    });
  }

  async function handleSubmit(event?: FormEvent) {
    event?.preventDefault();
    if (saving || loading || !customer) return;
    const nextErrors = validateCustomerForm(values);
    setErrors(nextErrors);
    if (hasCustomerFormErrors(nextErrors)) {
      // Bring the first invalid field into view so the error is not missed.
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLInputElement>(
            `[data-edit-customer-form="${formId}"] .border-danger`,
          )
          ?.focus();
      });
      return;
    }
    await onSave({
      ...values,
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      email: values.email.trim(),
      phone: values.phone.trim(),
      street: values.street.trim(),
      apt: values.apt.trim(),
      city: values.city.trim(),
      state: values.state.trim().toUpperCase(),
      zip: values.zip.trim(),
      secondStreet: values.secondStreet.trim(),
      secondApt: values.secondApt.trim(),
      secondCity: values.secondCity.trim(),
      secondState: values.secondState.trim().toUpperCase(),
      secondZip: values.secondZip.trim(),
      deliveryDayOverride: values.deliveryDayOverride.trim().toLowerCase(),
      secondDeliveryDayOverride: values.secondDeliveryDayOverride
        .trim()
        .toLowerCase(),
    });
  }

  const showLoading = loading && !dirtyRef.current;

  return (
    <Modal
      open={open}
      title="Edit Customer"
      onClose={saving ? () => undefined : onClose}
      size="lg"
      className="max-w-[640px]"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="dark"
            type="submit"
            form={formId}
            loading={saving}
            disabled={loading || !customer}
          >
            Save Changes
          </Button>
        </>
      }
    >
      <form
        id={formId}
        data-edit-customer-form={formId}
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        aria-busy={showLoading || undefined}
      >
        {showLoading ? (
          <p className="mb-4 text-[12px] text-[#8A8A8A]">
            Loading customer details…
          </p>
        ) : null}

        <fieldset
          disabled={saving || showLoading}
          className="min-w-0 space-y-5 disabled:opacity-70"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label="Name"
              htmlFor={`${formId}-first`}
              labelClassName={FIELD_LABEL}
              error={errors.firstName}
            >
              <Input
                id={`${formId}-first`}
                value={values.firstName}
                onChange={(event) => update("firstName", event.target.value)}
                className={cn(
                  "w-full",
                  errors.firstName && INVALID_FIELD_BORDER,
                )}
                autoComplete="off"
              />
            </FormField>
            <FormField
              label="Lastname"
              htmlFor={`${formId}-last`}
              labelClassName={FIELD_LABEL}
            >
              <Input
                id={`${formId}-last`}
                value={values.lastName}
                onChange={(event) => update("lastName", event.target.value)}
                className="w-full"
                autoComplete="off"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label="Email"
              htmlFor={`${formId}-email`}
              labelClassName={FIELD_LABEL}
            >
              <Input
                id={`${formId}-email`}
                type="email"
                value={values.email}
                readOnly
                disabled
                title="Email is the customer's sign-in and can't be changed here."
                className="w-full cursor-not-allowed bg-[#F3F3F1] text-[#6B6B6B]"
              />
            </FormField>
            <FormField
              label="Phone"
              htmlFor={`${formId}-phone`}
              labelClassName={FIELD_LABEL}
            >
              <Input
                id={`${formId}-phone`}
                type="tel"
                value={values.phone}
                onChange={(event) => update("phone", event.target.value)}
                onBlur={(event) =>
                  update(
                    "phone",
                    formatPhoneValue(event.target.value) || event.target.value,
                  )
                }
                className="w-full"
                autoComplete="off"
              />
            </FormField>
          </div>

          <AddressSection
            idPrefix={`${formId}-primary`}
            title="Delivery Information"
            keys={PRIMARY_KEYS}
            values={values}
            errors={errors}
            lookup={primaryLookup}
            overrideLabel="Delivery day override"
            showOverride={overrideSupported}
            onChange={update}
          />

          <AddressSection
            idPrefix={`${formId}-second`}
            title="Second Address Delivery Information"
            keys={SECOND_KEYS}
            values={values}
            errors={errors}
            lookup={secondLookup}
            overrideLabel="Second delivery day override"
            showOverride={overrideSupported}
            unavailableNote={
              secondSupported
                ? undefined
                : "Not available yet: the server can't save a second address."
            }
            onChange={update}
          />
        </fieldset>
      </form>
    </Modal>
  );
}
