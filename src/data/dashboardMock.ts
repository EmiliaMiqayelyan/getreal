export type ChartMode = "daily" | "weekly" | "monthly";

export type ChartPoint = {
  name: string;
  value: number;
};

export type DashboardStatCard = {
  title: string;
  value: string;
  subtitle: string;
};

export type DashboardStatusRow = {
  label: string;
  value: number;
};

export type DashboardTopCustomer = {
  id: string;
  name: string;
  orders: number;
};

export const DASHBOARD_STATS = {
  totalRevenue: "$5,285.30",
  totalExpenses: "$3,160.50",
  totalOrders: "41",
  totalCustomers: "6",
} as const;

export const DASHBOARD_ORDER_STATUS = {
  requests: 4,
  packingReady: 28,
  onTheWay: 0,
  completed: 0,
  pendingSupplierOrders: 3,
} as const;

export const DASHBOARD_LOCATION_OPTIONS = [
  "Main Warehouse",
  "Brooklyn",
  "Queens",
  "Manhattan",
] as const;

export const DASHBOARD_WEEKDAY_OPTIONS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const DASHBOARD_TOP_CUSTOMERS: DashboardTopCustomer[] = [
  { id: "sarah-johnson", name: "Sarah Johnson", orders: 15 },
  { id: "michael-chen", name: "Michael Chen", orders: 23 },
];

export const DASHBOARD_ORDERS_CHART: Record<ChartMode, ChartPoint[]> = {
  daily: [
    { name: "Jun 24", value: 10 },
    { name: "Jun 25", value: 24 },
    { name: "Jun 26", value: 14 },
    { name: "Jun 27", value: 9 },
    { name: "Jun 28", value: 20 },
    { name: "Jun 29", value: 38 },
    { name: "Jun 30", value: 32 },
  ],
  weekly: [
    { name: "May 19", value: 62 },
    { name: "May 26", value: 74 },
    { name: "Jun 2", value: 58 },
    { name: "Jun 9", value: 81 },
    { name: "Jun 16", value: 69 },
    { name: "Jun 23", value: 93 },
    { name: "Jun 30", value: 88 },
  ],
  monthly: [
    { name: "Jan", value: 210 },
    { name: "Feb", value: 246 },
    { name: "Mar", value: 198 },
    { name: "Apr", value: 274 },
    { name: "May", value: 301 },
    { name: "Jun", value: 328 },
    { name: "Jul", value: 286 },
  ],
};

export const DASHBOARD_REVENUE_CHART: Record<ChartMode, ChartPoint[]> = {
  daily: [
    { name: "Jun 24", value: 85 },
    { name: "Jun 25", value: 190 },
    { name: "Jun 26", value: 115 },
    { name: "Jun 27", value: 70 },
    { name: "Jun 28", value: 145 },
    { name: "Jun 29", value: 335 },
    { name: "Jun 30", value: 285 },
  ],
  weekly: [
    { name: "May 19", value: 820 },
    { name: "May 26", value: 960 },
    { name: "Jun 2", value: 740 },
    { name: "Jun 9", value: 1120 },
    { name: "Jun 16", value: 890 },
    { name: "Jun 23", value: 1280 },
    { name: "Jun 30", value: 1190 },
  ],
  monthly: [
    { name: "Jan", value: 3120 },
    { name: "Feb", value: 3480 },
    { name: "Mar", value: 2910 },
    { name: "Apr", value: 4020 },
    { name: "May", value: 4560 },
    { name: "Jun", value: 5285 },
    { name: "Jul", value: 4710 },
  ],
};
