import { useCallback, useEffect, useRef, useState } from "react";
import { getActiveProductsPage } from "../services/product-search.service";
import type { Product, SpecialityType } from "../types/types";

export const PRODUCT_SEARCH_DEBOUNCE_MS = 300;

export function formatShownActiveProducts(shown: number, total: number) {
  return `Mostrando ${shown} de ${total} ${
    total === 1 ? "produto ativo" : "produtos ativos"
  }`;
}

interface UseActiveProductSearchOptions {
  // Sem categoria (ou com `enabled` falso) nada é buscado e a lista fica vazia.
  productType: SpecialityType | null | undefined;
  specialistId?: string;
  perPage: number;
  enabled?: boolean;
}

/**
 * Seletor de produtos ativos com busca e paginação no servidor.
 *
 * Mesma abordagem da "Gestão de Produtos" (#270): a busca digitada é aplicada
 * com debounce e só a resposta da última requisição vale, porque digitar
 * rápido dispara várias e elas podem voltar fora de ordem. "Carregar mais"
 * acrescenta a próxima página, então nenhum produto fica fora do alcance por
 * causa do limite de 100 itens por página do backend.
 */
export function useActiveProductSearch({
  productType,
  specialistId,
  perPage,
  enabled = true,
}: UseActiveProductSearchOptions) {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latestRequest = useRef(0);
  // Total da última página aplicada, para notar mudança no catálogo ao paginar.
  const totalRef = useRef(0);
  const active = Boolean(enabled && productType);

  useEffect(() => {
    const timer = setTimeout(
      () => setSearch(searchInput.trim()),
      PRODUCT_SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchPage = useCallback(
    async (targetPage: number, append: boolean) => {
      if (!active || !productType) return;
      const requestId = ++latestRequest.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const query = { perPage, search, specialistId };
        let replace = !append;
        let result = await getActiveProductsPage(productType, {
          ...query,
          page: targetPage,
        });
        if (requestId !== latestRequest.current) return;
        if (append && result.pagination.total !== totalRef.current) {
          // O catálogo mudou entre as páginas (produto criado ou desativado).
          // Com paginação por deslocamento isso pula ou repete itens, então a
          // lista recomeça da primeira página.
          replace = true;
          result = await getActiveProductsPage(productType, {
            ...query,
            page: 1,
          });
          if (requestId !== latestRequest.current) return;
        }
        const { products: pageProducts, pagination } = result;
        totalRef.current = pagination.total;
        setProducts((current) => {
          if (replace) return pageProducts;
          // Total igual não garante a mesma lista (um produto criado e outro
          // desativado entre as páginas); sem isso o item apareceria duas vezes.
          const seen = new Set(current.map((product) => product.id));
          return [
            ...current,
            ...pageProducts.filter((product) => !seen.has(product.id)),
          ];
        });
        setPage(pagination.current_page);
        setTotal(pagination.total);
        setHasMore(Boolean(pagination.has_next));
      } catch (caught) {
        if (requestId !== latestRequest.current) return;
        console.error("Erro ao buscar produtos:", caught);
        if (!append) {
          totalRef.current = 0;
          setProducts([]);
          setTotal(0);
          setHasMore(false);
        }
        setError(
          (caught as { friendlyMessage?: string })?.friendlyMessage ??
            "Não foi possível carregar os produtos.",
        );
      } finally {
        if (requestId === latestRequest.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [active, productType, specialistId, perPage, search],
  );

  // Busca, categoria ou especialista novos sempre recomeçam da primeira página.
  useEffect(() => {
    if (!active) {
      latestRequest.current++;
      totalRef.current = 0;
      setProducts([]);
      setPage(0);
      setTotal(0);
      setHasMore(false);
      setLoading(false);
      setLoadingMore(false);
      setError(null);
      return;
    }
    void fetchPage(1, false);
  }, [active, fetchPage]);

  // Enquanto a busca digitada não foi aplicada (debounce), carregar mais
  // traria a página seguinte do termo antigo.
  const searchPending = searchInput.trim() !== search;

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore || searchPending) return;
    void fetchPage(page + 1, true);
  }, [loading, loadingMore, hasMore, searchPending, fetchPage, page]);

  const retry = useCallback(() => {
    void fetchPage(1, false);
  }, [fetchPage]);

  // Limpa o termo na hora, sem esperar o debounce (ex.: ao fechar um modal).
  const clearSearch = useCallback(() => {
    setSearchInput("");
    setSearch("");
  }, []);

  return {
    products,
    total,
    // Durante uma busca nova (digitando ou aguardando a 1ª página) o
    // `hasMore` ainda é do termo anterior; esconde o "Carregar mais" até a
    // resposta chegar em vez de mostrar um botão que não faz nada.
    hasMore: hasMore && !loading && !searchPending,
    // Cobre também o intervalo entre ativar e o efeito disparar a 1ª busca,
    // para a tela não piscar "nenhum produto" antes de carregar.
    loading: loading || (active && page === 0 && !error),
    loadingMore,
    error,
    searchInput,
    setSearchInput,
    search,
    searchPending,
    loadMore,
    retry,
    clearSearch,
  };
}
