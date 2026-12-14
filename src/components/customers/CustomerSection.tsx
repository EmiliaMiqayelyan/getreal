import { CustomerTable } from "@/components/customers/CustomerTable";
import type { Customer } from "@/types/customer";

type CustomerSectionProps = {
  title: string;
  customers: Customer[];
  /** Defaults to `customers.length`. Pass API total when the list is server-paged. */
  count?: number;
};

export function CustomerSection({
  title,
  customers,
  count,
}: CustomerSectionProps) {
  const displayCount = count ?? customers.length;
  return (
    <section className="space-y-3">
      <h2 className="text-foreground text-[15px] font-semibold">
        {title}{" "}
        <span className="font-semibold text-[#6B7180]">
          ({displayCount})
        </span>
      </h2>
      <CustomerTable customers={customers} />
    </section>
  );
}
