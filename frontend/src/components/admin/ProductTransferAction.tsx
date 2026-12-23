import { useState } from "react";
import {
  transferAdminProduct,
  type AdminCatalogProduct,
  type JourneyProductType,
} from "../../services/admin-specialist-journey.service";
import type { Specialist } from "../../services/specialists.service";

// "Transferir" de um produto para outro especialista ativo da mesma
// especialidade. Serve à jornada e à lista geral de produtos.
export default function ProductTransferAction({
  productType,
  product,
  specialists,
  onTransferred,
  onError,
}: {
  productType: JourneyProductType;
  product: AdminCatalogProduct;
  specialists: Specialist[];
  onTransferred: () => void;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState("");
  const targets = specialists.filter(
    (item) =>
      item.is_active !== false &&
      item.speciality === productType &&
      item.id !== product.specialist_id,
  );

  const confirm = async () => {
    const target = targets.find((item) => item.id === targetId);
    if (!target) return;
    if (
      !window.confirm(
        `Transferir este produto para ${target.name} ${target.surname}?`,
      )
    ) {
      return;
    }
    try {
      await transferAdminProduct(productType, product.id, target.id);
      setOpen(false);
      onTransferred();
    } catch (caught) {
      onError(
        (caught as { friendlyMessage?: string })?.friendlyMessage ??
          "Não foi possível transferir o produto.",
      );
    }
  };

  if (!open) {
    return (
      <button
        className="mr-3 text-ink underline"
        onClick={() => {
          setTargetId("");
          setOpen(true);
        }}
      >
        Transferir
      </button>
    );
  }

  return (
    <span className="mr-3 inline-flex flex-wrap items-center justify-end gap-2">
      <select
        aria-label="Novo especialista responsável"
        value={targetId}
        onChange={(event) => setTargetId(event.target.value)}
        className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
      >
        <option value="">Selecione o especialista</option>
        {targets.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} {item.surname}
          </option>
        ))}
      </select>
      <button
        className="text-ink underline disabled:opacity-50"
        disabled={!targetId}
        onClick={() => void confirm()}
      >
        Confirmar
      </button>
      <button className="text-muted underline" onClick={() => setOpen(false)}>
        Cancelar
      </button>
    </span>
  );
}
