import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  X,
  Search,
  Plus,
  Car,
  Ship,
  Plane,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import {
  assignProductToProcess,
  type Process,
} from "../../services/processes.service";
import type {
  Product,
  ProductCurrency,
  SpecialityType,
} from "../../types/types";
import { formatCurrency } from "../../lib/currency";
import {
  formatShownActiveProducts,
  useActiveProductSearch,
} from "../../hooks/useActiveProductSearch";
import Button from "../ui/button";

interface ProductSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  process: Process;
  specialistId: string;
  specialistSpeciality: SpecialityType;
}

type ModalState = "selecting" | "assigning" | "success" | "error";

interface ProductItem {
  id: string;
  type: SpecialityType;
  marca: string;
  modelo: string;
  valor: number | string;
  currency: ProductCurrency;
  ano: number;
  imageUrl?: string;
}

const PRODUCTS_PER_PAGE = 20;

function toProductItem(product: Product, type: SpecialityType): ProductItem {
  return {
    id: product.id,
    type,
    marca: product.marca,
    modelo: product.modelo,
    valor: product.valor,
    currency: product.currency,
    ano: product.ano ?? 0,
    imageUrl: product.imageUrl,
  };
}

/**
 * Modal para seleção de produto em processos de consultoria
 * O especialista usa este modal para atribuir um produto após a reunião com o cliente
 *
 * Lista só os produtos ATIVOS do especialista, com busca e paginação no
 * servidor ("Carregar mais"). Antes o modal pegava os 100 mais novos e
 * filtrava no navegador, então os mais antigos não podiam ser vinculados.
 */
export default function ProductSelectorModal({
  isOpen,
  onClose,
  onSuccess,
  process,
  specialistId,
  specialistSpeciality,
}: ProductSelectorModalProps) {
  const [modalState, setModalState] = useState<ModalState>("selecting");
  const [selectedProduct, setSelectedProduct] = useState<ProductItem | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState("");
  const navigate = useNavigate();

  const catalog = useActiveProductSearch({
    productType: specialistSpeciality,
    specialistId,
    perPage: PRODUCTS_PER_PAGE,
    enabled: isOpen && Boolean(specialistId),
  });
  const catalogItems = catalog.products.map((product) =>
    toProductItem(product, specialistSpeciality),
  );
  // O produto escolhido fica fixo no topo mesmo quando uma busca nova não o
  // traz, como nos outros seletores: confirmar nunca vincula um item invisível.
  const productItems =
    selectedProduct &&
    !catalogItems.some((product) => product.id === selectedProduct.id)
      ? [selectedProduct, ...catalogItems]
      : catalogItems;
  // O spinner grande só aparece na primeira carga; numa busca nova a lista
  // anterior fica na tela (esmaecida) até a resposta chegar, sem piscar.
  const initialLoading = catalog.loading && productItems.length === 0;
  const refreshing = catalog.loading && productItems.length > 0;

  const productTypeConfig: Record<
    SpecialityType,
    { label: string; icon: React.ReactNode }
  > = {
    CAR: { label: "Carros", icon: <Car size={20} /> },
    BOAT: { label: "Embarcações", icon: <Ship size={20} /> },
    AIRCRAFT: { label: "Aeronaves", icon: <Plane size={20} /> },
  };

  const handleSelectProduct = (product: ProductItem) => {
    setSelectedProduct(product);
  };

  // Leva o especialista ao formulário de cadastro, já vinculado a este processo.
  // Depois de salvar, o produto criado é atribuído automaticamente ao processo.
  const handleCreateNew = () => {
    onClose();
    navigate(`/specialist/products/new?processId=${process.id}`);
  };

  const handleConfirmSelection = async () => {
    if (!selectedProduct) return;

    setModalState("assigning");
    setErrorMessage("");

    try {
      await assignProductToProcess(
        process.id,
        selectedProduct.type,
        selectedProduct.id,
      );

      setModalState("success");

      // Fecha o modal após 1.5 segundos
      setTimeout(() => {
        handleClose();
        onSuccess?.();
      }, 1500);
    } catch (error: any) {
      setModalState("error");
      setErrorMessage(
        error?.response?.data?.error?.message ||
          error?.message ||
          "Erro ao atribuir produto ao processo",
      );
    }
  };

  const handleClose = () => {
    setModalState("selecting");
    catalog.clearSearch();
    setSelectedProduct(null);
    setErrorMessage("");
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-primary/10 rounded-lg text-primary">
              {productTypeConfig[specialistSpeciality].icon}
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Selecionar Produto
              </h2>
              <p className="text-sm text-gray-500">
                Escolha um{" "}
                {productTypeConfig[specialistSpeciality].label
                  .toLowerCase()
                  .slice(0, -1)}{" "}
                para este processo de consultoria
              </p>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
            disabled={modalState === "assigning"}
          >
            <X size={20} className="text-gray-500" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {modalState === "error" && (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <div className="p-4 bg-red-100 rounded-full">
                <AlertCircle size={40} className="text-red-600" />
              </div>
              <p className="text-gray-800 font-medium">Erro</p>
              <p className="text-gray-600 text-center max-w-md">
                {errorMessage}
              </p>
              <Button
                onClick={() => {
                  setErrorMessage("");
                  setModalState("selecting");
                }}
                variant="solid"
              >
                Tentar Novamente
              </Button>
            </div>
          )}

          {modalState === "success" && (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <div className="p-4 bg-green-100 rounded-full">
                <CheckCircle2 size={40} className="text-green-600" />
              </div>
              <p className="text-gray-800 font-medium">Produto Atribuído!</p>
              <p className="text-gray-600 text-center">
                O processo foi atualizado e avançará para a fase de negociação.
              </p>
            </div>
          )}

          {(modalState === "selecting" || modalState === "assigning") && (
            <>
              {/* Search + Cadastrar novo produto */}
              <div className="flex gap-3 mb-4">
                <div className="relative flex-1">
                  <Search
                    size={18}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                  />
                  <input
                    type="search"
                    placeholder="Buscar por marca, modelo, estado ou ano..."
                    aria-label="Buscar produtos"
                    value={catalog.searchInput}
                    onChange={(e) => catalog.setSearchInput(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
                    disabled={modalState === "assigning"}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCreateNew}
                  disabled={modalState === "assigning"}
                  className="flex items-center gap-1.5 px-4 py-2.5 border border-primary text-primary rounded-lg hover:bg-primary/5 transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Plus size={18} />
                  Cadastrar novo
                </button>
              </div>

              {/* Products List */}
              {initialLoading ? (
                <div className="flex flex-col items-center justify-center py-12 gap-4">
                  <Loader2 size={40} className="animate-spin text-primary" />
                  <p className="text-gray-600">Carregando seus produtos...</p>
                </div>
              ) : catalog.error && productItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 gap-3">
                  <p className="text-gray-600 text-center">{catalog.error}</p>
                  <Button onClick={catalog.retry} variant="light">
                    Tentar Novamente
                  </Button>
                </div>
              ) : productItems.length === 0 ? (
                <div className="text-center py-8 text-gray-500">
                  {catalog.search
                    ? "Nenhum produto encontrado com este termo"
                    : "Você não possui produtos ativos cadastrados"}
                </div>
              ) : (
                <>
                  <p className="flex items-center gap-2 text-sm text-gray-500 mb-3">
                    {catalogItems.length > 0
                      ? formatShownActiveProducts(
                          catalogItems.length,
                          catalog.total,
                        )
                      : catalog.search
                        ? "Nenhum produto encontrado com este termo"
                        : "Você não possui produtos ativos cadastrados"}
                    {refreshing && (
                      <span
                        role="status"
                        className="inline-flex items-center gap-1 text-gray-400"
                      >
                        <Loader2 size={14} className="animate-spin" />
                        Buscando...
                      </span>
                    )}
                  </p>
                  <div
                    className={`grid grid-cols-1 sm:grid-cols-2 gap-4 transition-opacity ${
                      refreshing ? "opacity-60" : ""
                    }`}
                    aria-busy={refreshing}
                  >
                    {productItems.map((product) => (
                      <div
                        key={`${product.type}-${product.id}`}
                        onClick={() =>
                          modalState !== "assigning" &&
                          handleSelectProduct(product)
                        }
                        className={`
                          border rounded-xl p-4 cursor-pointer transition-all
                          ${
                            selectedProduct?.id === product.id &&
                            selectedProduct?.type === product.type
                              ? "border-primary bg-primary/5 ring-2 ring-primary/30"
                              : "border-gray-200 hover:border-gray-300 hover:shadow-sm"
                          }
                          ${modalState === "assigning" ? "opacity-50 cursor-not-allowed" : ""}
                        `}
                      >
                        <div className="flex gap-4">
                          {/* Product Image */}
                          <div className="w-20 h-20 bg-gray-100 rounded-lg overflow-hidden flex-shrink-0">
                            {product.imageUrl ? (
                              <img
                                src={product.imageUrl}
                                alt={`${product.marca} ${product.modelo}`}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-gray-400">
                                {productTypeConfig[product.type].icon}
                              </div>
                            )}
                          </div>

                          {/* Product Info */}
                          <div className="flex-1 min-w-0">
                            <h3 className="font-medium text-gray-900 truncate">
                              {product.marca} {product.modelo}
                            </h3>
                            <p className="text-sm text-gray-500">
                              Ano: {product.ano}
                            </p>
                            <p className="text-sm font-semibold text-primary mt-1">
                              {formatCurrency(product.valor, product.currency)}
                            </p>
                          </div>

                          {/* Selection indicator */}
                          {selectedProduct?.id === product.id &&
                            selectedProduct?.type === product.type && (
                              <div className="flex-shrink-0">
                                <CheckCircle2
                                  size={24}
                                  className="text-primary"
                                />
                              </div>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                  {catalog.error && (
                    <p className="text-sm text-red-600 text-center mt-4">
                      {catalog.error}
                      {/* Só o produto fixado na tela: sem isso não haveria como
                          tentar a busca de novo. */}
                      {catalogItems.length === 0 && (
                        <button
                          type="button"
                          onClick={catalog.retry}
                          className="ml-2 font-medium underline"
                        >
                          Tentar novamente
                        </button>
                      )}
                    </p>
                  )}
                  {catalog.hasMore && (
                    <div className="flex justify-center mt-4">
                      <Button
                        type="button"
                        variant="light"
                        onClick={catalog.loadMore}
                        disabled={
                          catalog.loadingMore ||
                          catalog.searchPending ||
                          modalState === "assigning"
                        }
                      >
                        {catalog.loadingMore ? (
                          <>
                            <Loader2 size={18} className="animate-spin" />
                            Carregando...
                          </>
                        ) : (
                          "Carregar mais"
                        )}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {(modalState === "selecting" || modalState === "assigning") && (
          <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-between">
            <div className="text-sm text-gray-600">
              {selectedProduct ? (
                <span>
                  Selecionado:{" "}
                  <strong>
                    {selectedProduct.marca} {selectedProduct.modelo}
                  </strong>
                </span>
              ) : (
                <span>Selecione um produto para continuar</span>
              )}
            </div>
            <div className="flex gap-3">
              <Button
                onClick={handleClose}
                variant="light"
                disabled={modalState === "assigning"}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleConfirmSelection}
                variant="solid"
                disabled={!selectedProduct || modalState === "assigning"}
              >
                {modalState === "assigning" ? (
                  <>
                    <Loader2 size={18} className="animate-spin mr-2" />
                    Atribuindo...
                  </>
                ) : (
                  "Confirmar Seleção"
                )}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
