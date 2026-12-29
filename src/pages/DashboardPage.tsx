import { useEffect, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  DollarSign,
  Package,
  ShoppingCart,
  TrendingUp,
  Truck,
  Users,
} from "lucide-react";
import { useNavigate } from "react-router";

import { Header } from "@/components/layout/AdminHeader";
import { ROUTES } from "@/constants";
import {
  DASHBOARD_LOCATION_OPTIONS,
  DASHBOARD_ORDER_STATUS,
  DASHBOARD_ORDERS_CHART,
  DASHBOARD_REVENUE_CHART,
  DASHBOARD_STATS,
  DASHBOARD_TOP_CUSTOMERS,
  DASHBOARD_WEEKDAY_OPTIONS,
  type ChartMode,
  type ChartPoint,
} from "@/data/dashboardMock";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { cn } from "@/utils/cn";

function DashboardFilter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const display = value || label;

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6B6B6B] transition-colors hover:text-[#111118]"
      >
        <span>{display}</span>
        <ChevronDown
          size={14}
          className={cn(
            "text-[#9A9A9A] transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open ? (
        <ul
          role="listbox"
          aria-label={label}
          className="absolute top-[calc(100%+8px)] left-0 z-30 min-w-[160px] overflow-hidden rounded-[8px] border border-[#00000014] bg-white py-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
        >
          <li role="presentation">
            <button
              type="button"
              role="option"
              aria-selected={value === ""}
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className={cn(
                "flex h-9 w-full items-center px-3 text-left text-[13px]",
                value === ""
                  ? "bg-[#28402B] font-medium text-white"
                  : "text-[#111118] hover:bg-[#F5F5F3]",
              )}
            >
              {label}
            </button>
          </li>
          {options.map((option) => {
            const selected = option === value;
            return (
              <li key={option} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(option);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex h-9 w-full items-center px-3 text-left text-[13px]",
                    selected
                      ? "bg-[#28402B] font-medium text-white"
                      : "text-[#111118] hover:bg-[#F5F5F3]",
                  )}
                >
                  {option}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function ChartToggle({
  value,
  onChange,
}: {
  value: ChartMode;
  onChange: (mode: ChartMode) => void;
}) {
  return (
    <div className="inline-flex items-center rounded-[8px] bg-[#EFEFED] p-0.5">
      {(["Daily", "Weekly", "Monthly"] as const).map((label) => {
        const mode = label.toLowerCase() as ChartMode;
        const active = value === mode;
        return (
          <button
            key={label}
            type="button"
            onClick={() => onChange(mode)}
            className={cn(
              "rounded-[6px] px-3 py-1.5 text-[12px] font-medium transition-colors",
              active
                ? "bg-white text-[#111118] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                : "text-[#8A8A8A] hover:text-[#111118]",
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function AreaChartCard({
  title,
  data,
  mode,
  onModeChange,
  yFormatter,
}: {
  title: string;
  data: ChartPoint[];
  mode: ChartMode;
  onModeChange: (mode: ChartMode) => void;
  yFormatter?: (value: number) => string;
}) {
  const gradientId = `grad-${title.replace(/\s+/g, "-").toLowerCase()}`;

  return (
    <section className="rounded-[12px] border border-[#00000014] bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-[#111118]">{title}</h2>
        <ChartToggle value={mode} onChange={onModeChange} />
      </div>

      <div className="h-[240px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#28402B" stopOpacity={0.28} />
                <stop offset="100%" stopColor="#28402B" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="4 4"
              vertical={false}
              stroke="#E8E8E6"
            />
            <XAxis
              dataKey="name"
              axisLine={false}
              tickLine={false}
              tick={{ fill: "#9A9A9A", fontSize: 11 }}
              dy={8}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              width={42}
              tick={{ fill: "#9A9A9A", fontSize: 11 }}
              tickFormatter={(value: number) =>
                yFormatter ? yFormatter(value) : String(value)
              }
            />
            <Tooltip
              formatter={(value) =>
                typeof value === "number"
                  ? yFormatter
                    ? yFormatter(value)
                    : value
                  : String(value)
              }
              contentStyle={{
                borderRadius: 8,
                border: "1px solid #ECECEA",
                fontSize: 12,
              }}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke="#28402B"
              strokeWidth={2.5}
              fill={`url(#${gradientId})`}
              dot={false}
              activeDot={{ r: 4, fill: "#28402B" }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

export default function DashboardPage() {
  useDocumentTitle("Dashboard");

  const navigate = useNavigate();
  const [ordersMode, setOrdersMode] = useState<ChartMode>("daily");
  const [revenueMode, setRevenueMode] = useState<ChartMode>("daily");
  const [locationFilter, setLocationFilter] = useState("");
  const [weekdayFilter, setWeekdayFilter] = useState("");

  const statCards = [
    {
      title: "Total Revenue",
      value: DASHBOARD_STATS.totalRevenue,
      subtitle: "All time revenue",
      icon: DollarSign,
      iconBg: "bg-[#E8F2EA]",
      iconColor: "text-[#28402B]",
    },
    {
      title: "Total Expenses",
      value: DASHBOARD_STATS.totalExpenses,
      subtitle: "From product orders",
      icon: TrendingUp,
      iconBg: "bg-[#FDECEC]",
      iconColor: "text-[#E25B5B]",
      onClick: () => navigate(ROUTES.productOrders),
    },
    {
      title: "Total Orders",
      value: DASHBOARD_STATS.totalOrders,
      subtitle: "Total customer orders",
      icon: ShoppingCart,
      iconBg: "bg-[#FFF0E8]",
      iconColor: "text-[#F57850]",
      onClick: () => navigate(ROUTES.customerOrders),
    },
    {
      title: "Total Customers",
      value: DASHBOARD_STATS.totalCustomers,
      subtitle: "Active customers",
      icon: Users,
      iconBg: "bg-[#EAF1FB]",
      iconColor: "text-[#4B7CC9]",
      onClick: () => navigate(ROUTES.customers),
    },
  ];

  const statusRows = [
    {
      label: "Requests",
      value: DASHBOARD_ORDER_STATUS.requests,
      icon: Clock,
      iconBg: "bg-[#FFF0E8]",
      iconColor: "text-[#E07A4F]",
    },
    {
      label: "Packing & Ready",
      value: DASHBOARD_ORDER_STATUS.packingReady,
      icon: Package,
      iconBg: "bg-[#EAF1FB]",
      iconColor: "text-[#4B7CC9]",
    },
    {
      label: "On the Way",
      value: DASHBOARD_ORDER_STATUS.onTheWay,
      icon: Truck,
      iconBg: "bg-[#F0EBFA]",
      iconColor: "text-[#7B5EA7]",
    },
    {
      label: "Completed",
      value: DASHBOARD_ORDER_STATUS.completed,
      icon: Check,
      iconBg: "bg-[#E8F6EC]",
      iconColor: "text-[#3AA149]",
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FAFAFA]">
      <Header
        title="Dashboard"
        toolbar={
          <div className="flex items-center gap-6">
            <DashboardFilter
              label="Location"
              value={locationFilter}
              options={DASHBOARD_LOCATION_OPTIONS}
              onChange={setLocationFilter}
            />
            <DashboardFilter
              label="Weekday"
              value={weekdayFilter}
              options={DASHBOARD_WEEKDAY_OPTIONS}
              onChange={setWeekdayFilter}
            />
          </div>
        }
      />

      <div className="flex-1 overflow-auto bg-[#FAFAFA] px-4 py-5 md:px-7 md:py-5">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {statCards.map((card) => {
            const Icon = card.icon;
            const content = (
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[13px] font-medium text-[#8A8A8A]">
                    {card.title}
                  </p>
                  <p className="mt-2 text-[26px] font-semibold tracking-tight text-[#111118]">
                    {card.value}
                  </p>
                  <p className="mt-1 text-[12px] text-[#9A9A9A]">
                    {card.subtitle}
                  </p>
                </div>
                <div
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-full",
                    card.iconBg,
                    card.iconColor,
                  )}
                >
                  <Icon size={18} />
                </div>
              </div>
            );

            if (!card.onClick) {
              return (
                <div
                  key={card.title}
                  className="rounded-[12px] border border-[#00000014] bg-white p-4 text-left"
                >
                  {content}
                </div>
              );
            }

            return (
              <button
                key={card.title}
                type="button"
                onClick={card.onClick}
                className="rounded-[12px] border border-[#00000014] bg-white p-4 text-left transition-colors hover:bg-[#FCFCFB]"
              >
                {content}
              </button>
            );
          })}
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)]">
          <div className="space-y-4">
            <AreaChartCard
              title="Recent Orders"
              data={DASHBOARD_ORDERS_CHART[ordersMode]}
              mode={ordersMode}
              onModeChange={setOrdersMode}
            />
            <AreaChartCard
              title="Revenue Overview"
              data={DASHBOARD_REVENUE_CHART[revenueMode]}
              mode={revenueMode}
              onModeChange={setRevenueMode}
              yFormatter={(value) => `$${value}`}
            />
          </div>

          <div className="space-y-4">
            <section className="rounded-[12px] border border-[#00000014] bg-white p-5">
              <h2 className="mb-4 text-[15px] font-semibold text-[#111118]">
                Order Status
              </h2>

              <div className="space-y-1">
                {statusRows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <button
                      key={row.label}
                      type="button"
                      onClick={() => navigate(ROUTES.customerOrders)}
                      className="flex w-full items-center gap-3 rounded-[8px] px-1 py-2.5 text-left transition-colors hover:bg-[#FAFAF8]"
                    >
                      <div
                        className={cn(
                          "flex size-9 shrink-0 items-center justify-center rounded-[10px]",
                          row.iconBg,
                          row.iconColor,
                        )}
                      >
                        <Icon size={16} strokeWidth={1.75} />
                      </div>
                      <span className="min-w-0 flex-1 text-[13px] font-medium text-[#111118]">
                        {row.label}
                      </span>
                      <span className="shrink-0 text-[14px] font-semibold text-[#111118]">
                        {row.value}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="my-3 border-t border-[#00000014]" />

              <button
                type="button"
                onClick={() => navigate(ROUTES.productOrders)}
                className="flex w-full items-center gap-3 rounded-[8px] px-1 py-2 text-left transition-colors hover:bg-[#FAFAF8]"
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-[#FFF0E8] text-[#E07A4F]">
                  <Package size={16} strokeWidth={1.75} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[#111118]">
                    Pending Orders from Suppliers
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#9A9A9A]">
                    Awaiting delivery
                  </div>
                </div>
                <span className="shrink-0 text-[14px] font-semibold text-[#111118]">
                  {DASHBOARD_ORDER_STATUS.pendingSupplierOrders}
                </span>
              </button>
            </section>

            <section className="rounded-[12px] border border-[#00000014] bg-white p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[#111118]">
                  Top Customers
                </h2>
                <button
                  type="button"
                  onClick={() => navigate(ROUTES.customers)}
                  className="inline-flex items-center gap-0.5 text-[13px] font-medium text-[#2B5B31]"
                >
                  View All
                  <ArrowUpRight size={13} />
                </button>
              </div>

              <div className="divide-y divide-[#00000014]">
                {DASHBOARD_TOP_CUSTOMERS.map((customer) => (
                  <button
                    key={customer.id}
                    type="button"
                    onClick={() => navigate(ROUTES.customers)}
                    className="flex w-full items-center justify-between py-3 text-left transition-colors first:pt-1 last:pb-0 hover:opacity-80"
                  >
                    <div>
                      <div className="text-[13px] font-medium text-[#111118]">
                        {customer.name}
                      </div>
                      <div className="mt-0.5 text-[12px] text-[#9A9A9A]">
                        {customer.orders} orders
                      </div>
                    </div>
                    <ArrowUpRight size={15} className="text-[#B0B0B0]" />
                  </button>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
