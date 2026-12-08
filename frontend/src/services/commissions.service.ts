import api from "./api";
import type { ProductCurrency } from "../lib/currency";

export type SaleCommission = {
  processId: string;
  productType: string | null;
  productLabel: string;
  clientName: string;
  specialistName: string;
  saleValue: number;
  /** Moeda do negócio; os valores vêm sem conversão. */
  currency: ProductCurrency;
  totalCommission: number;
  totalCommissionRate: number; // % da venda
  specialistValue: number;
  officeName: string | null;
  officeValue: number; // 0 quando não há escritório
  platformValue: number;
  /** Mantido para compatibilidade; não é a base da taxa do escritório. */
  restante: number;
  signedAt: string | null;
};

// Fluxo de comissão por venda (ADMIN) — lido do snapshot dos contratos.
export async function getSalesCommissions(): Promise<SaleCommission[]> {
  const { data } = await api.get<SaleCommission[]>("commissions/sales");
  return data;
}
