import { formatPhoneValue, parseAddressParts } from "@/utils/format";
import type { AdminCustomer } from "@/types/admin";

export const ZIP_CODE = /^\d{5}(?:-\d{4})?$/;

export type CustomerFormValues = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  street: string;
  apt: string;
  city: string;
  state: string;
  zip: string;
  secondStreet: string;
  secondApt: string;
  secondCity: string;
  secondState: string;
  secondZip: string;
  deliveryDayOverride: string;
  secondDeliveryDayOverride: string;
  blocked: boolean;
  subscribed: boolean;
};

export type CustomerFormErrors = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  state?: string;
  zip?: string;
  secondStreet?: string;
  secondState?: string;
  secondZip?: string;
};

export function customerFormFromRecord(
  customer: AdminCustomer,
): CustomerFormValues {
  const parsed = parseAddressParts(
    customer.fullAddress,
    customer.shortLocation,
  );
  return {
    firstName: customer.firstName === "N/A" ? "" : customer.firstName,
    lastName: customer.lastName,
    email: customer.email,
    phone: formatPhoneValue(customer.phone) || customer.phone,
    street: customer.street?.trim() || parsed.street,
    apt: customer.apt?.trim() || parsed.apt,
    city: customer.city?.trim() || parsed.city,
    state: customer.state?.trim() || parsed.state,
    zip: customer.zip?.trim() || parsed.zip,
    secondStreet: customer.secondStreet?.trim() ?? "",
    secondApt: customer.secondApt?.trim() ?? "",
    secondCity: customer.secondCity?.trim() ?? "",
    secondState: customer.secondState?.trim() ?? "",
    secondZip: customer.secondZip?.trim() ?? "",
    deliveryDayOverride: customer.deliveryDayOverride?.trim() ?? "",
    secondDeliveryDayOverride: customer.secondDeliveryDayOverride?.trim() ?? "",
    blocked: Boolean(customer.blocked),
    subscribed: Boolean(customer.subscribed),
  };
}

export function validateCustomerForm(
  input: CustomerFormValues,
): CustomerFormErrors {
  const errors: CustomerFormErrors = {};
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();

  // Email is read-only in the edit form and is not sent, so it is not checked.
  if (!firstName) errors.firstName = "First name is required.";

  const fullName = [firstName, lastName].filter(Boolean).join(" ");
  if (fullName && fullName.length < 2) {
    errors.firstName = "Name must be at least 2 characters.";
  }

  if (input.state.trim() && !/^[A-Za-z]{2}$/.test(input.state.trim())) {
    errors.state = "Enter a 2-letter state.";
  }

  if (input.zip.trim() && !ZIP_CODE.test(input.zip.trim())) {
    errors.zip = "Enter a valid ZIP code.";
  }

  if (
    input.secondState.trim() &&
    !/^[A-Za-z]{2}$/.test(input.secondState.trim())
  ) {
    errors.secondState = "Enter a 2-letter state.";
  }

  if (input.secondZip.trim() && !ZIP_CODE.test(input.secondZip.trim())) {
    errors.secondZip = "Enter a valid ZIP code.";
  }

  // A second address is optional, but a partial one cannot be delivered to.
  const secondStarted = [
    input.secondStreet,
    input.secondApt,
    input.secondCity,
    input.secondState,
    input.secondZip,
  ].some((value) => value.trim());
  if (secondStarted) {
    if (!input.secondStreet.trim()) {
      errors.secondStreet = "Add a street address or clear the second address.";
    }
    if (!input.secondZip.trim()) {
      errors.secondZip = "Add a ZIP code or clear the second address.";
    }
  }

  return errors;
}

export function hasCustomerFormErrors(errors: CustomerFormErrors) {
  return Object.values(errors).some(Boolean);
}
