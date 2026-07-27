export interface Network {
  id: string;
  name: string;
  color: string;
}

export interface DataBundle {
  id: string;
  size: string;
  validity: string;
  price: number;
  cashback: number;
}

export interface TvProvider {
  id: string;
  name: string;
}

export interface TvPackage {
  id: string;
  name: string;
  price: number;
  providerId: string;
}

export interface BillCategory {
  id: string;
  name: string;
  icon: string;
}

export interface BillProvider {
  id: string;
  name: string;
  categoryId: string;
}

export interface Bookmaker {
  id: string;
  name: string;
  color: string;
}

export interface ElectricityProvider {
  id: string;
  name: string;
  fullName: string;
  color: string;
}

export type MeterType = "prepaid" | "postpaid";

export const NETWORKS: Network[] = [
  { id: "mtn", name: "MTN", color: "#FFC107" },
  { id: "airtel", name: "Airtel", color: "#E53935" },
  { id: "glo", name: "Glo", color: "#4CAF50" },
  { id: "9mobile", name: "9mobile", color: "#2E7D32" },
];

export const AIRTIME_AMOUNTS = [100, 200, 300, 500, 1000, 2000];

export const DATA_BUNDLES: DataBundle[] = [
  { id: "d1", size: "500MB", validity: "1 Day", price: 150, cashback: 9 },
  { id: "d2", size: "1GB", validity: "1 Day", price: 300, cashback: 18 },
  { id: "d3", size: "2GB", validity: "7 Days", price: 500, cashback: 30 },
  { id: "d4", size: "3GB", validity: "30 Days", price: 1000, cashback: 60 },
  { id: "d5", size: "5GB", validity: "30 Days", price: 1500, cashback: 90 },
  { id: "d6", size: "10GB", validity: "30 Days", price: 3000, cashback: 180 },
];

export const TV_PROVIDERS: TvProvider[] = [
  { id: "dstv", name: "DStv" },
  { id: "gotv", name: "GOtv" },
  { id: "startimes", name: "Startimes" },
];

export const TV_PACKAGES: TvPackage[] = [
  { id: "t1", name: "Compact", price: 2500, providerId: "dstv" },
  { id: "t2", name: "Compact Plus", price: 4500, providerId: "dstv" },
  { id: "t3", name: "Premium", price: 8000, providerId: "dstv" },
  { id: "t4", name: "GOtv Max", price: 1800, providerId: "gotv" },
  { id: "t5", name: "GOtv Jolli", price: 1200, providerId: "gotv" },
  { id: "t6", name: "Basic", price: 900, providerId: "startimes" },
  { id: "t7", name: "Smart", price: 1500, providerId: "startimes" },
];

export const BILL_CATEGORIES: BillCategory[] = [
  { id: "water", name: "Water", icon: "water-outline" },
  { id: "internet", name: "Internet", icon: "wifi-outline" },
  { id: "others", name: "Others", icon: "ellipsis-horizontal" },
];

export const BILL_PROVIDERS: BillProvider[] = [
  { id: "fctwb", name: "FCT Water Board", categoryId: "water" },
  { id: "lswc", name: "Lagos Water Corporation", categoryId: "water" },
  { id: "spectranet", name: "Spectranet", categoryId: "internet" },
  { id: "smile", name: "Smile", categoryId: "internet" },
];

// Real Nigerian electricity distribution companies (DISCOs) — Electricity
// gets its own dedicated screen (matching how prominently it appears in
// production fintech apps) rather than living inside the generic Bills
// category picker above.
export const ELECTRICITY_PROVIDERS: ElectricityProvider[] = [
  { id: "aedc", name: "AEDC", fullName: "Abuja Electricity Distribution Company", color: "#1565C0" },
  { id: "ekedc", name: "EKEDC", fullName: "Eko Electricity Distribution Company", color: "#2D6A4F" },
  { id: "ikedc", name: "IKEDC", fullName: "Ikeja Electric", color: "#F59E0B" },
  { id: "ibedc", name: "IBEDC", fullName: "Ibadan Electricity Distribution Company", color: "#E53935" },
  { id: "eedc", name: "EEDC", fullName: "Enugu Electricity Distribution Company", color: "#7C3AED" },
  { id: "phed", name: "PHED", fullName: "Port Harcourt Electricity Distribution Company", color: "#0EA5E9" },
  { id: "kedco", name: "KEDCO", fullName: "Kano Electricity Distribution Company", color: "#C2410C" },
  { id: "jed", name: "JED", fullName: "Jos Electricity Distribution Company", color: "#059669" },
];

export const ELECTRICITY_AMOUNTS = [1000, 2000, 5000, 10000, 20000, 50000];

export const BOOKMAKERS: Bookmaker[] = [
  { id: "bet9ja", name: "Bet9ja", color: "#2D6A4F" },
  { id: "sportybet", name: "SportyBet", color: "#E53935" },
  { id: "1xbet", name: "1xBet", color: "#1565C0" },
  { id: "betking", name: "BetKing", color: "#FF8F00" },
];

export const BETTING_AMOUNTS = [500, 1000, 2000, 5000];

export const CASHBACK_PERCENT = 6;
export const CASHBACK_BALANCE = 456;
