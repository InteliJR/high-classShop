import api from "./api";
import type { PaginationMeta, Product, ResponseAPI } from "../types/types";
import {
  resolveImportResponse,
  type CsvImportResponse,
  type ImportJobAcceptedResponse,
} from "./product-import-jobs.service";

export type JourneyProductType = "CAR" | "BOAT" | "AIRCRAFT";
export type ProductImportMode = "ADDITIVE" | "SYNCHRONIZE";

const resourceByType: Record<JourneyProductType, string> = {
  CAR: "cars",
  BOAT: "boats",
  AIRCRAFT: "aircrafts",
};

export type AdminCatalogProduct = Product & {
  is_active: boolean;
  specialist?: { id: string; name: string; surname: string } | null;
  // Lista de gestão: por que o admin não pode agir em nome do dono (null = pode).
  owner_block?: string | null;
};

export type ProductStatusFilter = "all" | "active" | "inactive";

export type AdminClientOption = {
  id: string;
  name: string;
  surname: string;
  email: string;
};

export async function getAdminClientOptions(
  search = "",
): Promise<AdminClientOption[]> {
  const response = await api.get<AdminClientOption[]>(
    "/processes/admin/client-options",
    { params: { search } },
  );
  return response.data;
}

// Catálogo de gestão (ativos + inativos) de um especialista. Serve à jornada
// do admin (o interceptor injeta target_specialist_id) e à tela "Gestão de
// Produtos" do próprio especialista (o backend força o id dele).
// `specialistId` fixa o especialista da tela, sem depender do que outra aba
// deixou no localStorage. `allSpecialists` (só admin) lista os de todos.
export async function getAdminSpecialistProducts(
  productType: JourneyProductType,
  page: number,
  perPage: number,
  search?: string,
  scope: {
    status?: ProductStatusFilter;
    specialistId?: string;
    allSpecialists?: boolean;
  } = {},
): Promise<{ products: AdminCatalogProduct[]; pagination: PaginationMeta }> {
  const resource = resourceByType[productType];
  const trimmedSearch = search?.trim();
  const response = await api.get<ResponseAPI<any, Record<string, unknown>>>(
    `/${resource}/admin/all`,
    {
      params: {
        page,
        perPage,
        ...(trimmedSearch ? { search: trimmedSearch } : {}),
        ...(scope.status && scope.status !== "all"
          ? { status: scope.status }
          : {}),
        ...(scope.specialistId
          ? { target_specialist_id: scope.specialistId }
          : {}),
        ...(scope.allSpecialists ? { target_specialist_id: undefined } : {}),
      },
    },
  );
  const products = response.data.data.map((raw) => ({
    ...raw,
    valor: Number(raw.valor),
    imageUrl:
      raw.images?.find((image: { is_primary: boolean }) => image.is_primary)
        ?.image_url ?? "",
  }));
  return { products, pagination: response.data.meta.pagination };
}

// Desativa (tira do catálogo) ou reativa um produto. Sem `specialistId`, o
// interceptor usa o especialista da jornada; a lista geral passa o dono.
export async function setAdminProductActive(
  productType: JourneyProductType,
  productId: string,
  active: boolean,
  specialistId?: string,
): Promise<void> {
  const resource = resourceByType[productType];
  const config = specialistId
    ? { params: { target_specialist_id: specialistId } }
    : undefined;
  if (active) await api.patch(`/${resource}/${productId}/reactivate`, {}, config);
  else await api.delete(`/${resource}/${productId}`, config);
}

// Transfere o produto para outro especialista. O backend bloqueia (409)
// enquanto houver processo ou agendamento em andamento.
export async function transferAdminProduct(
  productType: JourneyProductType,
  productId: string,
  specialistId: string,
): Promise<void> {
  const resource = resourceByType[productType];
  await api.patch(`/${resource}/${productId}/specialist`, {
    specialist_id: specialistId,
  });
}

export type CsvImportPreview = {
  productType: JourneyProductType;
  targetSpecialistId: string;
  mode: ProductImportMode;
  requiresExplicitConfirmation: boolean;
  synchronizePreviewToken?: string;
  impact: {
    incomingItems: number;
    activeItemsBefore: number;
    matchingItems: number;
    newOrReactivatedItems: number;
    deactivationCandidates: number;
    autoIdentifierNewItems?: number;
    autoIdentifierReactivatedItems?: number;
  };
};

function importForm(
  file: File,
  specialistId: string,
  mode: ProductImportMode,
  confirmSynchronize = false,
  synchronizePreviewToken?: string,
): FormData {
  const form = new FormData();
  form.append("file", file);
  form.append("specialist_id", specialistId);
  form.append("mode", mode);
  form.append("confirm_synchronize", String(confirmSynchronize));
  if (synchronizePreviewToken) {
    form.append("synchronize_preview_token", synchronizePreviewToken);
  }
  return form;
}

export async function previewAdminCatalogCsv(
  productType: JourneyProductType,
  specialistId: string,
  file: File,
  mode: ProductImportMode,
): Promise<CsvImportPreview> {
  const resource = resourceByType[productType];
  const response = await api.post<CsvImportPreview>(
    `/${resource}/import-csv/preview`,
    importForm(file, specialistId, mode),
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return response.data;
}

export async function importAdminCatalogCsv(
  productType: JourneyProductType,
  specialistId: string,
  file: File,
  mode: ProductImportMode,
  confirmSynchronize: boolean,
  synchronizePreviewToken?: string,
): Promise<CsvImportResponse> {
  const resource = resourceByType[productType];
  const response = await api.post<
    CsvImportResponse | ImportJobAcceptedResponse
  >(
    `/${resource}/import-csv`,
    importForm(
      file,
      specialistId,
      mode,
      confirmSynchronize,
      synchronizePreviewToken,
    ),
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return resolveImportResponse(response.data);
}
