import { useEffect, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  getAdminSpecialistProducts,
  setAdminProductActive,
  type AdminCatalogProduct,
  type JourneyProductType,
  type ProductStatusFilter,
} from "../../services/admin-specialist-journey.service";
import {
  getSpecialists,
  type Specialist,
} from "../../services/specialists.service";
import { formatCurrency } from "../../lib/currency";
import { PageHeader } from "../../components/patterns/PageHeader";
import ProductTransferAction from "../../components/admin/ProductTransferAction";
import Button from "../../components/ui/button";
import { Alert } from "../../components/ui/alert";

const TYPE_LABELS: Record<JourneyProductType, string> = {
  CAR: "Carros",
  BOAT: "Embarcações",
  AIRCRAFT: "Aeronaves",
};

// Lista geral de produtos de todos os especialistas, com filtro de situação.
// As ações rodam em nome do especialista dono do produto. Tipo, situação,
// busca e página ficam na URL para a edição voltar com a lista como estava.
export default function AdminProductsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const typeParam = params.get("type") as JourneyProductType;
  const productType = TYPE_LABELS[typeParam] ? typeParam : "CAR";
  const statusParam = params.get("status");
  const status: ProductStatusFilter =
    statusParam === "active" || statusParam === "inactive" ? statusParam : "all";
  const search = params.get("search") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);

  const [searchInput, setSearchInput] = useState(search);
  const [totalPages, setTotalPages] = useState(1);
  const [products, setProducts] = useState<AdminCatalogProduct[]>([]);
  const [specialists, setSpecialists] = useState<Specialist[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const updateParams = (changes: Record<string, string | number>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          next.set(key, String(value));
        }
        return next;
      },
      { replace: true },
    );

  // A busca também muda pela URL (ex.: clicar em "Produtos" no menu).
  useEffect(() => setSearchInput(search), [search]);

  useEffect(() => {
    void getSpecialists()
      .then(setSpecialists)
      .catch(() => setSpecialists([]));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getAdminSpecialistProducts(productType, page, 20, search, {
      status,
      allSpecialists: true,
    })
      .then((result) => {
        if (cancelled) return;
        const pages = Math.max(1, result.pagination.total_pages);
        setProducts(result.products);
        setTotalPages(pages);
        // Reativar/desativar pode esvaziar a última página do filtro.
        if (page > pages) updateParams({ page: pages });
      })
      .catch(() => {
        if (cancelled) return;
        // Não deixa os itens do filtro anterior sob o novo tipo.
        setProducts([]);
        setError("Não foi possível carregar os produtos.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productType, status, search, page, reloadKey]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    updateParams({ search: searchInput.trim(), page: 1 });
  };

  const reload = () => setReloadKey((key) => key + 1);

  const setActive = async (product: AdminCatalogProduct, active: boolean) => {
    const question = active
      ? `Reativar ${product.marca} ${product.modelo} no catálogo?`
      : `Desativar ${product.marca} ${product.modelo} do catálogo?`;
    if (!window.confirm(question)) return;
    setError(null);
    try {
      await setAdminProductActive(
        productType,
        product.id,
        active,
        product.specialist_id,
      );
      reload();
    } catch (caught) {
      setError(
        (caught as { friendlyMessage?: string })?.friendlyMessage ??
          "Não foi possível alterar o produto.",
      );
    }
  };

  // Edita em nome do dono sem trocar o especialista da jornada.
  const edit = (product: AdminCatalogProduct) =>
    navigate(
      `/admin/products/edit/${productType.toLowerCase()}s/${product.id}?specialist=${product.specialist_id}`,
      { state: { returnTo: `/admin/products?${params}` } },
    );

  return (
    <section className="space-y-5">
      <PageHeader title="Produtos" />

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex gap-1 rounded-lg border border-border bg-surface p-1">
          {(Object.keys(TYPE_LABELS) as JourneyProductType[]).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={productType === type}
              onClick={() => updateParams({ type, page: 1 })}
              className={`rounded-md px-3 py-1.5 text-sm ${productType === type ? "bg-ink text-surface" : "text-ink-soft"}`}
            >
              {TYPE_LABELS[type]}
            </button>
          ))}
        </div>
        <select
          aria-label="Situação no catálogo"
          value={status}
          onChange={(event) =>
            updateParams({ status: event.target.value, page: 1 })
          }
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
        >
          <option value="all">Ativos e inativos</option>
          <option value="active">Só ativos</option>
          <option value="inactive">Só inativos</option>
        </select>
        <form onSubmit={submitSearch} className="flex gap-2">
          <input
            aria-label="Buscar produto"
            placeholder="Marca, modelo ou ano"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          <Button type="submit" variant="light">
            Buscar
          </Button>
        </form>
      </div>

      {error && <Alert variant="danger">{error}</Alert>}

      <div className="overflow-x-auto rounded-xl border border-border bg-surface p-5">
        {loading ? (
          <p className="py-8 text-center text-muted">Carregando produtos…</p>
        ) : products.length === 0 ? (
          !error && (
            <p className="py-8 text-center text-muted">Nenhum produto encontrado.</p>
          )
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th className="pb-3">Produto</th>
                <th className="pb-3">Especialista</th>
                <th className="pb-3">Valor</th>
                <th className="pb-3">Catálogo</th>
                <th className="pb-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const blocked = Boolean(product.owner_block) || !product.specialist_id;
                return (
                  <tr key={product.id} className="border-b border-border-soft">
                    <td className="py-3 font-medium text-ink">
                      {product.marca} {product.modelo}
                    </td>
                    <td className="py-3">
                      {product.specialist
                        ? `${product.specialist.name} ${product.specialist.surname}`
                        : "-"}
                    </td>
                    <td className="py-3">
                      {formatCurrency(product.valor, product.currency)}
                    </td>
                    <td className="py-3">
                      <span
                        className={`rounded-full px-2 py-1 text-xs ${product.is_active ? "bg-status-ok-wash text-status-ok" : "bg-border-soft text-muted"}`}
                      >
                        {product.is_active ? "Ativo" : "Inativo"}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      <button
                        className="mr-3 text-ink underline disabled:no-underline disabled:opacity-40"
                        disabled={blocked}
                        onClick={() => edit(product)}
                      >
                        Editar
                      </button>
                      <ProductTransferAction
                        productType={productType}
                        product={product}
                        specialists={specialists}
                        onTransferred={reload}
                        onError={setError}
                      />
                      {product.is_active ? (
                        <button
                          className="text-status-bad underline disabled:no-underline disabled:opacity-40"
                          disabled={!product.specialist_id}
                          onClick={() => void setActive(product, false)}
                        >
                          Desativar
                        </button>
                      ) : (
                        <button
                          className="text-ink underline disabled:no-underline disabled:opacity-40"
                          disabled={blocked}
                          onClick={() => void setActive(product, true)}
                        >
                          Reativar
                        </button>
                      )}
                      {blocked && (
                        <p className="mt-1 text-xs text-muted">
                          {product.owner_block ?? "Produto sem especialista responsável."}{" "}
                          {product.specialist_id
                            ? "Transfira o produto para editar ou reativar."
                            : "Transfira o produto para editar, desativar ou reativar."}
                        </p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="mt-4 flex items-center justify-between">
          <span className="text-sm text-muted">
            Página {page} de {totalPages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="light"
              disabled={page <= 1}
              onClick={() => updateParams({ page: page - 1 })}
            >
              <ChevronLeft size={16} /> Anterior
            </Button>
            <Button
              variant="light"
              disabled={page >= totalPages}
              onClick={() => updateParams({ page: page + 1 })}
            >
              Próxima <ChevronRight size={16} />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
