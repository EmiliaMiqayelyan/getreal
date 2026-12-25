import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import {
  FormField,
  INVALID_FIELD_BORDER,
} from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Switch } from "@/components/ui/Switch";
import type { AdminCustomer } from "@/types/admin";
import { cn } from "@/utils/cn";
import {
  customerFormFromRecord,
  hasCustomerFormErrors,
  validateCustomerForm,
  type CustomerFormErrors,
  type CustomerFormValues,
} from "@/utils/customerForm";

type EditCustomerModalProps = {
  open: boolean;
  customer: AdminCustomer | null;
  loading?: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave: (values: CustomerFormValues) => void | Promise<void>;
};

export function EditCustomerModal({
  open,
  customer,
  loading = false,
  saving = false,
  onClose,
  onSave,
}: EditCustomerModalProps) {
  const [values, setValues] = useState<CustomerFormValues>(() =>
    customer
      ? customerFormFromRecord(customer)
      : customerFormFromRecord({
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
        }),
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
    });
  }

  return (
    <Modal
      open={open}
      title="Edit Customer"
      onClose={saving ? () => undefined : onClose}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="dark"
            onClick={() => void handleSave()}
            loading={saving}
            disabled={loading || !customer}
          >
            Save
          </Button>
        </>
      }
    >
      {loading && !dirtyRef.current ? (
        <p className="mb-4 text-[12px] text-[#8A8A8A]">Loading customer details…</p>
      ) : null}

      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="First Name" required error={errors.firstName}>
            <Input
              value={values.firstName}
              onChange={(event) => update("firstName", event.target.value)}
              className={cn("w-full", errors.firstName && INVALID_FIELD_BORDER)}
              autoComplete="given-name"
            />
          </FormField>
          <FormField label="Last Name" error={errors.lastName}>
            <Input
              value={values.lastName}
              onChange={(event) => update("lastName", event.target.value)}
              className="w-full"
              autoComplete="family-name"
            />
          </FormField>
        </div>

        <FormField label="Email" required error={errors.email}>
          <Input
            type="email"
            value={values.email}
            onChange={(event) => update("email", event.target.value)}
            className={cn("w-full", errors.email && INVALID_FIELD_BORDER)}
            autoComplete="email"
          />
        </FormField>

        <FormField label="Phone" error={errors.phone}>
          <Input
            value={values.phone}
            onChange={(event) => update("phone", event.target.value)}
            className="w-full"
            autoComplete="tel"
          />
        </FormField>

        <FormField label="Street Address">
          <Input
            value={values.street}
            onChange={(event) => update("street", event.target.value)}
            className="w-full"
            autoComplete="street-address"
          />
        </FormField>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <FormField label="Apt / Unit">
            <Input
              value={values.apt}
              onChange={(event) => update("apt", event.target.value)}
              className="w-full"
            />
          </FormField>
          <FormField label="City">
            <Input
              value={values.city}
              onChange={(event) => update("city", event.target.value)}
              className="w-full"
            />
          </FormField>
          <FormField label="State" error={errors.state}>
            <Input
              value={values.state}
              onChange={(event) => update("state", event.target.value)}
              className={cn("w-full", errors.state && INVALID_FIELD_BORDER)}
              maxLength={2}
            />
          </FormField>
          <FormField label="ZIP" error={errors.zip}>
            <Input
              value={values.zip}
              onChange={(event) => update("zip", event.target.value)}
              className={cn("w-full", errors.zip && INVALID_FIELD_BORDER)}
            />
          </FormField>
        </div>

        <div className="flex flex-col gap-3 rounded-[12px] border border-[#00000014] px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-[#111118]">
                Subscribed
              </div>
              <div className="text-[12px] text-[#8A8A8A]">
                Customer receives marketing updates
              </div>
            </div>
            <Switch
              checked={values.subscribed}
              onCheckedChange={(next) => update("subscribed", next)}
              label="Subscribed"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-[#111118]">
                Blocked
              </div>
              <div className="text-[12px] text-[#8A8A8A]">
                Blocked customers appear under Inactive
              </div>
            </div>
            <Switch
              checked={values.blocked}
              onCheckedChange={(next) => update("blocked", next)}
              label="Blocked"
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}
