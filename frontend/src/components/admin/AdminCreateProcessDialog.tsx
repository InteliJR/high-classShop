import { useEffect, useState } from "react";
import { useAdminSpecialistJourney } from "../../contexts/AdminSpecialistJourneyContext";
import {
  getAdminClientOptions,
  type AdminClientOption,
} from "../../services/admin-specialist-journey.service";
import { createProcess } from "../../services/processes.service";
import {
  formatShownActiveProducts,
  useActiveProductSearch,
} from "../../hooks/useActiveProductSearch";
import type { Product } from "../../types/types";
import Button from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";

const PRODUCTS_PER_PAGE = 50;

export default function AdminCreateProcessDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const context = useAdminSpecialistJourney();
  const [clients, setClients] = useState<AdminClientOption[]>([]);
  const [clientId, setClientId] = useState("");
  // Guarda o produto inteiro: ele continua no select mesmo quando uma busca
  // nova não o traz na lista.
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const productId = selectedProduct?.id ?? "";
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Só produtos ativos do especialista, com busca e paginação no servidor.
  // Antes vinham os 100 mais novos (ativos e inativos) e os ativos eram
  // filtrados aqui, então os mais antigos nunca apareciam.
  const catalog = useActiveProductSearch({
    productType: context?.specialist.speciality,
    specialistId: context?.targetSpecialistId,
    perPage: PRODUCTS_PER_PAGE,
    enabled: open && Boolean(context?.targetSpecialistId),
  });
  const { clearSearch } = catalog;

  useEffect(() => {
    if (!open || !context) return;
    setError(null);
    clearSearch();
    void getAdminClientOptions()
      .then(setClients)
      .catch(() => setError("Não foi possível carregar os clientes."));
  }, [open, context?.targetSpecialistId, clearSearch]);

  // Produto escolhido para outro especialista não vale para o novo.
  useEffect(() => {
    setSelectedProduct(null);
  }, [context?.targetSpecialistId]);

  const productOptions =
    selectedProduct &&
    !catalog.products.some((product) => product.id === selectedProduct.id)
      ? [selectedProduct, ...catalog.products]
      : catalog.products;

  if (!context) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!clientId) return;
    setSubmitting(true);
    setError(null);
    try {
      await createProcess({
        client_id: clientId,
        specialist_id: context.targetSpecialistId,
        ...(productId
          ? {
              product_id: productId,
              product_type: context.specialist.speciality,
            }
          : {}),
        notes: notes || undefined,
      });
      setClientId("");
      setSelectedProduct(null);
      setNotes("");
      onCreated();
      onClose();
    } catch (caught: any) {
      setError(
        caught?.friendlyMessage ||
          caught?.response?.data?.message ||
          "Não foi possível criar o processo e seu agendamento.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent open={open} title="Novo processo assistido" className="w-[min(620px,94vw)]">
        <form onSubmit={submit} className="space-y-4 p-1">
          <p className="text-sm text-ink-soft">
            O processo e o agendamento pendente por e-mail serão criados juntos
            para {context.specialist.name}.
          </p>
          {error && <p className="rounded-lg bg-status-bad-wash p-3 text-sm text-status-bad">{error}</p>}
          <label className="block text-sm font-medium text-ink">
            Cliente
            <select required value={clientId} onChange={(event) => setClientId(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2">
              <option value="">Selecione o cliente</option>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.name} {client.surname} · {client.email}</option>)}
            </select>
          </label>
          <div className="space-y-1">
            <label htmlFor="admin-process-product" className="block text-sm font-medium text-ink">
              Produto (opcional para consultoria)
            </label>
            <Input
              type="search"
              value={catalog.searchInput}
              onChange={(event) => catalog.setSearchInput(event.target.value)}
              placeholder="Buscar por marca, modelo, estado ou ano"
              aria-label="Buscar produto"
            />
            <select
              id="admin-process-product"
              value={productId}
              onChange={(event) =>
                setSelectedProduct(
                  productOptions.find((product) => product.id === event.target.value) ?? null,
                )
              }
              disabled={catalog.loading}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 disabled:opacity-50"
            >
              <option value="">
                {catalog.loading ? "Carregando produtos…" : "Consultoria sem produto definido"}
              </option>
              {productOptions.map((product) => <option key={product.id} value={product.id}>{product.marca} {product.modelo}{product.ano ? ` · ${product.ano}` : ""}</option>)}
            </select>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-soft">
              <span>
                {catalog.error
                  ? catalog.error
                  : catalog.loading
                    ? "Buscando produtos ativos…"
                    : catalog.total === 0
                      ? catalog.search
                        ? "Nenhum produto ativo encontrado com esse termo."
                        : "Este especialista não tem produtos ativos."
                      : formatShownActiveProducts(catalog.products.length, catalog.total)}
              </span>
              {catalog.hasMore && (
                <Button
                  type="button"
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  onClick={catalog.loadMore}
                  disabled={catalog.loadingMore || catalog.searchPending}
                >
                  {catalog.loadingMore ? "Carregando…" : "Carregar mais"}
                </Button>
              )}
            </div>
          </div>
          <label className="block text-sm font-medium text-ink">
            Observações
            <textarea value={notes} onChange={(event) => setNotes(event.target.value)} className="mt-1 w-full rounded-lg border border-border px-3 py-2" rows={3} />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="light" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={submitting || !clientId}>{submitting ? "Criando…" : "Criar processo e agendamento"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
