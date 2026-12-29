import type { ReactNode } from "react";

import { Label } from "@/components/ui/Label";
import { cn } from "@/utils/cn";

type FormFieldProps = {
  label: string;
  htmlFor?: string;
  required?: boolean;
  error?: string;
  helper?: string;
  children: ReactNode;
  className?: string;
  labelClassName?: string;
};

/** Label + control + error/helper for consistent form fields. */
export function FormField({
  label,
  htmlFor,
  required,
  error,
  helper,
  children,
  className,
  labelClassName,
}: FormFieldProps) {
  return (
    <div className={cn("min-w-0", className)}>
      <Label htmlFor={htmlFor} required={required} className={labelClassName}>
        {label}
      </Label>
      {children}
      {error ? (
        <p className="text-danger mt-1 text-[11px]">{error}</p>
      ) : helper ? (
        <p className="text-muted mt-1 text-[11px]">{helper}</p>
      ) : null}
    </div>
  );
}

export const INVALID_FIELD_BORDER = "border-danger focus:border-danger";
