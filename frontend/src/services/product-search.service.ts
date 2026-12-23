import { getCars } from "./cars.service";
import { getBoats } from "./boats.service";
import { getAircrafts } from "./aircrafts.service";
import type { PaginationMeta, Product, SpecialityType } from "../types/types";

export interface ActiveProductsQuery {
  page: number;
  perPage: number;
  search?: string;
  // Sem especialista, busca no catálogo ativo da plataforma inteira.
  specialistId?: string;
}

/**
 * Uma página de produtos ATIVOS de uma categoria, com busca no servidor.
 *
 * Usa a listagem pública (`GET /{cars,boats,aircrafts}`), que já filtra
 * `is_active = true`, aceita `specialist_id` e `search` (marca, modelo, estado
 * ou ano exato) e ordena de forma estável (`created_at desc, id asc`). O
 * backend limita `perPage` a 100, então quem precisa de mais itens pagina.
 */
export async function getActiveProductsPage(
  productType: SpecialityType,
  { page, perPage, search, specialistId }: ActiveProductsQuery,
): Promise<{ products: Product[]; pagination: PaginationMeta }> {
  const trimmedSearch = search?.trim();
  const filters = {
    ...(specialistId ? { specialist_id: specialistId } : {}),
    ...(trimmedSearch ? { search: trimmedSearch } : {}),
  };

  if (productType === "CAR") {
    const { cars, pagination } = await getCars(page, perPage, filters);
    return { products: cars, pagination };
  }
  if (productType === "BOAT") {
    const { boats, pagination } = await getBoats(page, perPage, filters);
    return { products: boats, pagination };
  }
  const { aircrafts, pagination } = await getAircrafts(page, perPage, filters);
  return { products: aircrafts, pagination };
}
