import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import {
  FormField,
  INVALID_FIELD_BORDER,
} from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import type { AdminCustomer } from "@/types/admin";
import { cn } from "@/utils/cn";
import {
  customerFormFromRecord,
  hasCustomerFormErrors,
  validateCustomerForm,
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
const WEEKDAY_OPTIONS = [
  { value: "", label: "Use zip code day" },
  { value: "monday", label: "Monday" },
  { value: "tuesday", label: "Tuesday" },
  { value: "wednesday", label: "Wednesday" },
  { value: "thursday", label: "Thursday" },
  { value: "friday", label: "Friday" },
  { value: "saturday", label: "Saturday" },
  { value: "sunday", label: "Sunday" },
];

function DeliveryDateLabel({ day }: { day?: string }) {
  const label = day?.trim();
  if (!label) return null;
  return (
    <p className="text-[12px] font-medium text-[#F57850]">
      Delivery date: {label}
    </p>
  );
}

function AddressFields({
  street,
  apt,
  city,
  state,
  zip,
  stateError,
  zipError,
  onStreetChange,
  onAptChange,
  onCityChange,
  onStateChange,
  onZipChange,
}: {
  street: string;
  apt: string;
  city: string;
  state: string;
  zip: string;
  stateError?: string;
  zipError?: string;
  onStreetChange: (value: string) => void;
  onAptChange: (value: string) => void;
  onCityChange: (value: string) => void;
  onStateChange: (value: string) => void;
  onZipChange: (value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <FormField label="Street Address" labelClassName={FIELD_LABEL}>
        <Input
          value={street}
          onChange={(event) => onStreetChange(event.target.value)}
          className="w-full"
          autoComplete="street-address"
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <FormField label="Apt / Unit" labelClassName={FIELD_LABEL}>
          <Input
            value={apt}
            onChange={(event) => onAptChange(event.target.value)}
            className="w-full"
          />
        </FormField>
        <FormField label="City" labelClassName={FIELD_LABEL}>
          <Input
            value={city}
            onChange={(event) => onCityChange(event.target.value)}
            className="w-full"
          />
        </FormField>
        <FormField
          label="State"
          labelClassName={FIELD_LABEL}
          error={stateError}
        >
          <Input
            value={state}
            onChange={(event) => onStateChange(event.target.value)}
            className={cn("w-full", stateError && INVALID_FIELD_BORDER)}
            maxLength={2}
          />
        </FormField>
        <FormField label="ZIP" labelClassName={FIELD_LABEL} error={zipError}>
          <Input
            value={zip}
            onChange={(event) => onZipChange(event.target.value)}
            className={cn("w-full", zipError && INVALID_FIELD_BORDER)}
          />
        </FormField>
      </div>
    </div>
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

  function update<K extends keyof CustomerFormValues>(
    key: K,
    value: CustomerFormValues[K],
  ) {
    dirtyRef.current = true;
    setValues((current) => ({ ...current, [key]: value }));
    if (key in errors) {
      setErrors((current) => ({ ...current, [key]: undefined }));
    }
  }

  async function handleSave() {
    const nextErrors = validateCustomerForm(values);
    setErrors(nextErrors);
    if (hasCustomerFormErrors(nextErrors)) return;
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
            onClick={() => void handleSave()}
            loading={saving}
            disabled={loading || !customer}
          >
            Save Changes
          </Button>
        </>
      }
    >
      {loading && !dirtyRef.current ? (
        <p className="mb-4 text-[12px] text-[#8A8A8A]">
          Loading customer details…
        </p>
      ) : null}

      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            label="Name"
            labelClassName={FIELD_LABEL}
            error={errors.firstName}
          >
            <Input
              value={values.firstName}
              onChange={(event) => update("firstName", event.target.value)}
              className={cn("w-full", errors.firstName && INVALID_FIELD_BORDER)}
              autoComplete="given-name"
            />
          </FormField>
          <FormField label="Lastname" labelClassName={FIELD_LABEL}>
            <Input
              value={values.lastName}
              onChange={(event) => update("lastName", event.target.value)}
              className="w-full"
              autoComplete="family-name"
            />
          </FormField>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            label="Email"
            labelClassName={FIELD_LABEL}
            error={errors.email}
          >
            <Input
              type="email"
              value={values.email}
              disabled
              className="w-full bg-[#F3F3F1] text-[#6B6B6B]"
              autoComplete="email"
            />
          </FormField>
          <FormField label="Phone" labelClassName={FIELD_LABEL}>
            <Input
              value={values.phone}
              onChange={(event) => update("phone", event.target.value)}
              onBlur={(event) =>
                update(
                  "phone",
                  formatPhoneValue(event.target.value) || event.target.value,
                )
              }
              className="w-full"
              autoComplete="tel"
            />
          </FormField>
        </div>

        <section className="space-y-3">
          <h3 className="text-[14px] font-semibold text-[#111118]">
            Delivery Information
          </h3>
          <AddressFields
            street={values.street}
            apt={values.apt}
            city={values.city}
            state={values.state}
            zip={values.zip}
            stateError={errors.state}
            zipError={errors.zip}
            onStreetChange={(value) => update("street", value)}
            onAptChange={(value) => update("apt", value)}
            onCityChange={(value) => update("city", value)}
            onStateChange={(value) => update("state", value)}
            onZipChange={(value) => update("zip", value)}
          />
          <DeliveryDateLabel day={customer?.deliveryDay} />
          <FormField
            label="Delivery day override"
            labelClassName={FIELD_LABEL}
            helper="Leave blank to use the zip code assignment."
          >
            <Select
              value={values.deliveryDayOverride}
              onChange={(value) => update("deliveryDayOverride", value)}
              options={WEEKDAY_OPTIONS}
              aria-label="Primary delivery day override"
            />
          </FormField>
        </section>

        <section className="space-y-3">
          <h3 className="text-[14px] font-semibold text-[#111118]">
            Second Address Delivery Information
          </h3>
          <AddressFields
            street={values.secondStreet}
            apt={values.secondApt}
            city={values.secondCity}
            state={values.secondState}
            zip={values.secondZip}
            stateError={errors.secondState}
            zipError={errors.secondZip}
            onStreetChange={(value) => update("secondStreet", value)}
            onAptChange={(value) => update("secondApt", value)}
            onCityChange={(value) => update("secondCity", value)}
            onStateChange={(value) => update("secondState", value)}
            onZipChange={(value) => update("secondZip", value)}
          />
          <DeliveryDateLabel day={customer?.secondDeliveryDay} />
          <FormField
            label="Second delivery day override"
            labelClassName={FIELD_LABEL}
            helper="Leave blank to use the second zip code assignment."
          >
            <Select
              value={values.secondDeliveryDayOverride}
              onChange={(value) => update("secondDeliveryDayOverride", value)}
              options={WEEKDAY_OPTIONS}
              aria-label="Second delivery day override"
            />
          </FormField>
        </section>
      </div>
    </Modal>
  );
}
