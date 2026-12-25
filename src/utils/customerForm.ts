import { parseAddressParts } from "@/utils/format";
import type { AdminCustomer } from "@/types/admin";

const ZIP_CODE = /^\d{5}(?:-\d{4})?$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
    phone: customer.phone,
    street: customer.street?.trim() || parsed.street,
    apt: customer.apt?.trim() || parsed.apt,
    city: customer.city?.trim() || parsed.city,
    state: customer.state?.trim() || parsed.state,
    zip: customer.zip?.trim() || parsed.zip,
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
  const email = input.email.trim();

  if (!firstName) errors.firstName = "First name is required.";
  if (!email) errors.email = "Email is required.";
  else if (!EMAIL_PATTERN.test(email)) {
    errors.email = "Enter a valid email address.";
  }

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

  return errors;
}

export function hasCustomerFormErrors(errors: CustomerFormErrors) {
  return Object.values(errors).some(Boolean);
}
