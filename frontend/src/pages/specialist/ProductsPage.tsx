import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { useAuth } from "../../store/authStateManager";
import { deleteCar } from "../../services/cars.service";
import { deleteBoat } from "../../services/boats.service";
import { deleteAircraft } from "../../services/aircrafts.service";
import {
  getAdminSpecialistProducts,
  type AdminCatalogProduct,
} from "../../services/admin-specialist-journey.service";
import type { SpecialityType } from "../../types/types";
import Button from "../../components/ui/button";
import { Alert } from "../../components/ui/alert";
import { Card } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { PageHeader } from "../../components/patterns/PageHeader";
import ResponsiveProductList from "../../components/specialist/ResponsiveProductList";
import { productsListReturnState } from "../../lib/products-list-return";

const PRODUCTS_PER_PAGE = 20;
const SEARCH_DEBOUNCE_MS = 300;
// Página válida na URL: inteiro positivo de até 6 dígitos. Qualquer outra
// coisa (`abc`, `-1`, `3abc`, número gigante) vale como página 1.
const PAGE_PARAM_PATTERN = /^[1-9]\d{0,5}$/;

const productTypeRoute: Record<SpecialityType, string> = {
  CAR: "cars",
  BOAT: "boats",
  AIRCRAFT: "aircrafts",
};

const productTypeLabel: Record<SpecialityType, string> = {
  CAR: "Carros",
  BOAT: "Lanchas",
  AIRCRAFT: "Aeronaves",
};

/**
 * Gestão de produtos do especialista.
 *
 * Lista paginada no servidor via `/{tipo}/admin/all`, que o backend restringe
 * aos produtos do próprio especialista e inclui os inativos. Antes a tela
 * pegava os 100 primeiros produtos da plataforma inteira e filtrava no
 * navegador, então quem tinha itens fora desse recorte não os via.
 *
 * Página e busca ficam na URL (`?page=&q=`): ao voltar da edição de um
 * produto, a lista reabre onde o especialista estava (#273).
 */
export default function ProductsPage() {
  const navigate = useNavigate();
  const user = useAuth((state) => state.user);
  const speciality = user?.speciality as SpecialityType | undefined;

  const [searchParams, setSearchParams] = useSearchParams();
  const search = (searchParams.get("q") ?? "").trim();
  const pageParam = searchParams.get("page");
  const requestedPage =
    pageParam !== null && PAGE_PARAM_PATTERN.test(pageParam)
      ? Number(pageParam)
      : 1;

  const [products, setProducts] = useState<AdminCatalogProduct[]>([]);
  const [page, setPage] = useState(requestedPage);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(Boolean(speciality));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // A busca é local: o header do especialista não tem campo de pesquisa, e o
  // searchTerm do AppContext nunca era preenchido nesta tela. O campo começa
  // com o termo da URL; o termo aplicado é o `q` da URL.
  const [searchInput, setSearchInput] = useState(search);
  // Último `q` que o campo já reflete. Se a URL muda por fora (link da
  // sidebar, voltar do navegador), o campo passa a mostrar o termo da URL;
  // o próprio debounce atualiza esta ref antes de gravar a URL, para não
  // apagar o que o usuário continuou digitando.
  const searchShownInInput = useRef(search);

  // Só a resposta da última requisição vale: digitar rápido dispara várias e
  // elas podem voltar fora de ordem.
  const latestRequest = useRef(0);

  // `replace`: página e busca descrevem a mesma tela, então não empilham
  // histórico — o "voltar" do navegador sai da lista, não refaz cada clique.
  const goToPage = useCallback(
    (targetPage: number) =>
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (targetPage > 1) next.set("page", String(targetPage));
          else next.delete("page");
          return next;
        },
        { replace: true },
      ),
    [setSearchParams],
  );

  useEffect(() => {
    if (search === searchShownInInput.current) return;
    searchShownInInput.current = search;
    setSearchInput(search);
  }, [search]);

  // `page` inválido na URL é tratado como página 1; limpa a URL para não
  // levar o valor inválido adiante (por exemplo, no retorno da edição).
  useEffect(() => {
    if (pageParam !== null && pageParam !== String(requestedPage)) {
      goToPage(requestedPage);
    }
  }, [pageParam, requestedPage, goToPage]);

  // Busca nova sempre recomeça da primeira página.
  useEffect(() => {
    const term = searchInput.trim();
    if (term === search) return;
    const timer = setTimeout(() => {
      searchShownInInput.current = term;
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (term) next.set("q", term);
          else next.delete("q");
          next.delete("page");
          return next;
        },
        { replace: true },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, search, setSearchParams]);

  const loadProducts = useCallback(
    async (targetPage: number) => {
      if (!speciality) return;
      const requestId = ++latestRequest.current;
      let redirecting = false;
      setLoading(true);
      setError(null);
      try {
        const { products: pageProducts, pagination } =
          await getAdminSpecialistProducts(
            speciality,
            targetPage,
            PRODUCTS_PER_PAGE,
            search,
          );
        if (requestId !== latestRequest.current) return;
        // Página da URL além da última (lista encolheu ou link antigo): vai
        // para a última página em vez de mostrar a lista vazia.
        // O carregamento continua ligado até a nova página chegar, para não
        // piscar a lista vazia no meio do caminho.
        if (targetPage > 1 && targetPage > pagination.total_pages) {
          redirecting = true;
          goToPage(Math.max(1, Math.ceil(pagination.total_pages)));
          return;
        }
        setProducts(pageProducts);
        setPage(pagination.current_page);
        setTotal(pagination.total);
        setTotalPages(Math.max(1, Math.ceil(pagination.total_pages)));
      } catch (caught) {
        if (requestId !== latestRequest.current) return;
        console.error("Erro ao carregar produtos:", caught);
        setProducts([]);
        setError(
          (caught as { friendlyMessage?: string })?.friendlyMessage ??
            "Não foi possível carregar seus produtos.",
        );
      } finally {
        if (requestId === latestRequest.current && !redirecting) {
          setLoading(false);
        }
      }
    },
    [speciality, search, goToPage],
  );

  useEffect(() => {
    void loadProducts(requestedPage);
  }, [loadProducts, requestedPage]);

  const handleDelete = async (id: string) => {
    if (
      !window.confirm(
        "Desativar este produto? Ele sai do catálogo e continua na sua lista como inativo.",
      )
    ) {
      return;
    }

    setNotice(null);
    try {
      if (speciality === "CAR") await deleteCar(id);
      else if (speciality === "BOAT") await deleteBoat(id);
      else await deleteAircraft(id);
      // Atualiza só o item, sem recarregar: um reload aqui usaria a busca e a
      // página do momento do clique e poderia sobrescrever uma busca feita
      // enquanto o DELETE estava em andamento (e um erro do reload apareceria
      // junto com a mensagem de sucesso). Se o item já saiu da lista, nada muda.
      setProducts((current) =>
        current.map((product) =>
          product.id === id ? { ...product, is_active: false } : product,
        ),
      );
      setNotice("Produto desativado. Ele continua na lista como inativo.");
    } catch (caught) {
      console.error("Erro ao desativar produto:", caught);
      window.alert("Erro ao desativar produto");
    }
  };

  // Enquanto a busca digitada não foi aplicada (debounce), trocar de página
  // carregaria o resultado do termo antigo e logo voltaria para a página 1.
  const searchPending = searchInput.trim() !== search;

  const handleEdit = (id: string) => {
    if (!speciality) return;
    navigate(
      `/specialist/products/edit/${productTypeRoute[speciality]}/${id}`,
      // Leva página e busca para o formulário voltar ao mesmo ponto da lista.
      { state: productsListReturnState(`?${searchParams}`) },
    );
  };

  return (
    <div className="w-full">
      <PageHeader
        title="Gestão de Produtos"
        actions={
          <Button
            type="button"
            onClick={() => navigate("/specialist/products/new")}
          >
            <Plus size={16} />
            Novo Produto
          </Button>
        }
      />

      {!speciality ? (
        <Alert variant="warning" className="mb-4">
          Sua conta não tem uma especialidade definida, então não é possível
          listar seus produtos. Peça ao administrador para configurá-la.
        </Alert>
      ) : (
        <>
          <Alert variant="info" className="mb-4">
            <p>
              <span className="font-semibold">Sua especialidade:</span>{" "}
              {productTypeLabel[speciality]}
            </p>
          </Alert>

          {notice && (
            <Alert variant="success" className="mb-4" role="status">
              {notice}
            </Alert>
          )}

          {error && (
            <Alert variant="danger" className="mb-4">
              {error}
            </Alert>
          )}

          <Card>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-h2 font-semibold text-ink">
                {productTypeLabel[speciality]}
              </h2>
              {!loading && !error && (
                <span className="text-sm text-muted">
                  {total === 1 ? "1 produto" : `${total} produtos`}
                </span>
              )}
            </div>

            <div className="relative mb-4 max-w-md">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle"
                aria-hidden
              />
              <Input
                type="search"
                value={searchInput}
                onChange={(event) => {
                  setNotice(null);
                  setSearchInput(event.target.value);
                }}
                placeholder="Buscar por marca, modelo, estado ou ano"
                aria-label="Buscar produtos"
                className="pl-9"
              />
            </div>

            {loading ? (
              <p className="text-center text-muted py-8">Carregando...</p>
            ) : products.length === 0 ? (
              !error && (
                <p className="text-center text-muted py-8">
                  {search
                    ? "Nenhum produto encontrado com esse termo de pesquisa"
                    : "Nenhum produto cadastrado"}
                </p>
              )
            ) : (
              <ResponsiveProductList
                products={products}
                onEdit={handleEdit}
                onDelete={handleDelete}
              />
            )}

            {!loading && totalPages > 1 && (
              <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs sm:text-sm text-muted">
                  Página <span className="font-semibold">{page}</span> de{" "}
                  <span className="font-semibold">{totalPages}</span>
                </div>
                <div className="flex gap-2 justify-center sm:justify-end">
                  <Button
                    type="button"
                    variant="light"
                    onClick={() => goToPage(page - 1)}
                    disabled={page <= 1 || searchPending}
                    title="Anterior"
                  >
                    <ChevronLeft size={16} />
                    <span className="hidden sm:inline">Anterior</span>
                  </Button>
                  <Button
                    type="button"
                    variant="light"
                    onClick={() => goToPage(page + 1)}
                    disabled={page >= totalPages || searchPending}
                    title="Próxima"
                  >
                    <span className="hidden sm:inline">Próxima</span>
                    <ChevronRight size={16} />
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
