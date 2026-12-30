import { useState } from "react";

import { ChevronDownIcon, ChevronRightIcon } from "@/components/icons";
import { LocationHover } from "@/components/shared/LocationHover";
import { IdPill, Tag } from "@/components/ui/Badge";
import {
  DATA_TABLE,
  PINNED_HEADER,
  TABLE_HEADER,
  SUB_ROW_PAD,
} from "@/constants/table";
import type { Customer } from "@/types/customer";
import { cn } from "@/utils/cn";
import { formatCurrency } from "@/utils/format";

type CustomerTableProps = {
  customers: Customer[];
};

const COLUMNS = [
  "ID",
  "CUSTOMER",
  "EMAIL",
  "PHONE",
  "ADDRESS",
  "ORDERS",
  "TOTAL",
  "LAST ORDER",
] as const;

const ORDER_COLUMNS = ["ORDER", "DATE", "ITEMS", "TOTAL", "STATUS"] as const;

export function CustomerTable({ customers }: CustomerTableProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  function toggleRow(id: string) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  return (
    <div className="bg-surface w-full min-w-[960px] rounded-xl">
      <table className={DATA_TABLE}>
        <thead>
          <tr className="bg-surface border-b border-[#00000014]">
            <th className={cn("w-8 px-4 py-3", PINNED_HEADER)} aria-hidden />
            {COLUMNS.map((column) => (
              <th
                key={column}
                className={cn("px-3 py-3", TABLE_HEADER, PINNED_HEADER)}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {customers.map((customer) => {
            const expanded = expandedIds.has(customer.id);

            return (
              <CustomerRow
                key={customer.id}
                customer={customer}
                expanded={expanded}
                onToggle={() => toggleRow(customer.id)}
              />
            );
          })}
          {customers.length === 0 ? (
            <tr>
              <td
                colSpan={COLUMNS.length + 1}
                className="text-muted px-4 py-8 text-center text-sm"
              >
                No customers found
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

type CustomerRowProps = {
  customer: Customer;
  expanded: boolean;
  onToggle: () => void;
};

function CustomerRow({ customer, expanded, onToggle }: CustomerRowProps) {
  return (
    <>
      <tr
        className={cn(
          "bg-surface",
          expanded ? "border-b-0" : "border-b border-[#00000014]",
        )}
      >
        <td className="px-4 py-3.5">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={
              expanded ? `Collapse ${customer.name}` : `Expand ${customer.name}`
            }
            className={cn(
              "rounded p-0.5 transition-colors",
              expanded ? "text-badge" : "text-muted hover:text-foreground",
            )}
          >
            {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
          </button>
        </td>
        <td className="px-3 py-3.5">
          <IdPill>{customer.id}</IdPill>
        </td>
        <td className="px-3 py-3.5">
          <span className="text-foreground text-sm font-semibold">
            {customer.name}
          </span>
        </td>
        <td className="text-muted-strong px-3 py-3.5 text-sm">
          {customer.email}
        </td>
        <td className="text-muted-strong px-3 py-3.5 text-sm">
          {customer.phone}
        </td>
        <td className="text-muted-strong px-3 py-3.5 text-sm">
          <LocationHover
            className="text-muted-strong text-sm"
            fullAddress={customer.address}
          >
            {customer.address}
          </LocationHover>
        </td>
        <td className="text-foreground px-3 py-3.5 text-sm">
          {customer.orders}
        </td>
        <td className="text-foreground px-3 py-3.5 text-sm font-semibold">
          {formatCurrency(customer.total)}
        </td>
        <td className="text-muted-strong px-3 py-3.5 text-sm">
          {customer.lastOrder}
        </td>
      </tr>

      {expanded ? (
        <tr className="border-b border-[#00000014] last:border-b-0">
          <td colSpan={COLUMNS.length + 1} className="bg-[#FBF9F9] p-0">
            <div className={cn("border-t border-[#00000014]", SUB_ROW_PAD)}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#00000014] bg-[#FBF9F9]">
                      {ORDER_COLUMNS.map((column) => (
                        <th
                          key={column}
                          className={cn("px-3 py-2", TABLE_HEADER)}
                        >
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {customer.orderHistory.map((order) => (
                      <tr
                        key={order.id}
                        className="border-b border-[#00000014] bg-[#FBF9F9] last:border-b-0"
                      >
                        <td className="text-foreground px-3 py-2.5 text-sm font-semibold">
                          {order.id}
                        </td>
                        <td className="text-muted-strong px-3 py-2.5 text-sm">
                          {order.date}
                        </td>
                        <td className="text-foreground px-3 py-2.5 text-sm">
                          {order.items}
                        </td>
                        <td className="text-foreground px-3 py-2.5 text-sm font-semibold">
                          {formatCurrency(order.total)}
                        </td>
                        <td className="px-3 py-2.5">
                          <Tag>{order.status}</Tag>
                        </td>
                      </tr>
                    ))}
                    {customer.orderHistory.length === 0 ? (
                      <tr>
                        <td
                          colSpan={ORDER_COLUMNS.length}
                          className="text-muted px-3 py-4 text-sm"
                        >
                          No order history
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
