import { useEffect, useState } from "react";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import { AdminSpecialistJourneyProvider } from "../../contexts/AdminSpecialistJourneyContext";
import { setAdminSpecialistRequestTarget } from "../../lib/admin-specialist-journey";
import {
  getSpecialists,
  type Specialist,
} from "../../services/specialists.service";
import { Alert } from "../../components/ui/alert";
import ProductFormPage from "../specialist/ProductFormPage";

const TYPE_BY_PATH: Record<string, string> = {
  cars: "CAR",
  boats: "BOAT",
  aircrafts: "AIRCRAFT",
};

// Edição aberta pela lista geral de produtos: age em nome do dono só nesta
// aba, sem trocar o especialista da jornada, e volta para a lista como estava.
export default function AdminProductEditPage() {
  const { productType = "" } = useParams<{ productType: string }>();
  const ownerId = useSearchParams()[0].get("specialist");
  const state = useLocation().state as { returnTo?: string } | null;
  const returnTo = state?.returnTo ?? "/admin/products";
  const [owner, setOwner] = useState<Specialist | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSpecialists()
      .then((items) => {
        if (cancelled) return;
        const found = items.find((item) => item.id === ownerId);
        if (
          !found ||
          found.is_active === false ||
          found.speciality !== TYPE_BY_PATH[productType]
        ) {
          setError(
            "O especialista responsável por este produto não pode ser representado.",
          );
          return;
        }
        setAdminSpecialistRequestTarget(found.id);
        setOwner(found);
      })
      .catch(() => {
        if (!cancelled) setError("Não foi possível carregar o especialista.");
      });
    return () => {
      cancelled = true;
      setAdminSpecialistRequestTarget(null);
    };
  }, [ownerId, productType]);

  if (error) return <Alert variant="danger">{error}</Alert>;
  if (!owner) {
    return <p className="py-8 text-center text-muted">Carregando…</p>;
  }
  return (
    <AdminSpecialistJourneyProvider
      value={{ specialist: owner, targetSpecialistId: owner.id, returnTo }}
    >
      <p className="mb-3 text-sm text-ink-soft">
        Editando em nome de {owner.name} {owner.surname}.
      </p>
      <ProductFormPage />
    </AdminSpecialistJourneyProvider>
  );
}
