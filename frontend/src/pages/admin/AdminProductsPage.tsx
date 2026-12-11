import { useEffect, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  getAdminSpecialistProducts,
  setAdminProductActive,
  type AdminCatalogProduct,
  type JourneyProductType,
  type ProductStatusFilter,
} from "../../services/admin-specialist-journey.service";
import { persistAdminSpecialistTarget } from "../../lib/admin-specialist-journey";
import { formatCurrency } from "../../lib/currency";
import { PageHeader } from "../../components/patterns/PageHeader";
import Button from "../../components/ui/button";
import { Alert } from "../../components/ui/alert";

const TYPE_LABELS: Record<JourneyProductType, string> = {
  CAR: "Carros",
  BOAT: "Embarcações",
  AIRCRAFT: "Aeronaves",
};

// Lista geral de produtos de todos os especialistas, com filtro de situação.
// As ações rodam em nome do especialista dono do produto.
export default function AdminProductsPage() {
  const navigate = useNavigate();
  const [productType, setProductType] = useState<JourneyProductType>("CAR");
  const [status, setStatus] = useState<ProductStatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [products, setProducts] = useState<AdminCatalogProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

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
        setProducts(result.products);
        setTotalPages(Math.max(1, result.pagination.total_pages));
      })
      .catch(() => {
        if (!cancelled) setError("Não foi possível carregar os produtos.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productType, status, search, page, reloadKey]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput);
  };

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
      setReloadKey((key) => key + 1);
    } catch (caught) {
      setError(
        (caught as { friendlyMessage?: string })?.friendlyMessage ??
          "Não foi possível alterar o produto.",
      );
    }
  };

  // A edição vive na jornada do especialista dono do produto.
  const edit = (product: AdminCatalogProduct) => {
    if (!product.specialist_id) return;
    persistAdminSpecialistTarget(product.specialist_id);
    navigate(
      `/admin/journey/products/edit/${productType.toLowerCase()}s/${product.id}`,
    );
  };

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
              onClick={() => {
                setProductType(type);
                setPage(1);
              }}
              className={`rounded-md px-3 py-1.5 text-sm ${productType === type ? "bg-ink text-surface" : "text-ink-soft"}`}
            >
              {TYPE_LABELS[type]}
            </button>
          ))}
        </div>
        <select
          aria-label="Situação no catálogo"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as ProductStatusFilter);
            setPage(1);
          }}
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
          <p className="py-8 text-center text-muted">Nenhum produto encontrado.</p>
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
              {products.map((product) => (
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
                      className={`rounded-full px-2 py-1 text-xs ${product.is_active ? "bg-status-good-wash text-status-good" : "bg-border-soft text-muted"}`}
                    >
                      {product.is_active ? "Ativo" : "Inativo"}
                    </span>
                  </td>
                  <td className="py-3 text-right">
                    {product.specialist_id && (
                      <>
                        <button
                          className="mr-3 text-ink underline"
                          onClick={() => edit(product)}
                        >
                          Editar
                        </button>
                        {product.is_active ? (
                          <button
                            className="text-status-bad underline"
                            onClick={() => void setActive(product, false)}
                          >
                            Desativar
                          </button>
                        ) : (
                          <button
                            className="text-ink underline"
                            onClick={() => void setActive(product, true)}
                          >
                            Reativar
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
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
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={16} /> Anterior
            </Button>
            <Button
              variant="light"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
            >
              Próxima <ChevronRight size={16} />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
