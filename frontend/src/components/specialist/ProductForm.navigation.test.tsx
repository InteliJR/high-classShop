// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductForm from "./ProductForm";
import { productsListReturnState } from "../../lib/products-list-return";
import { AdminSpecialistJourneyProvider } from "../../contexts/AdminSpecialistJourneyContext";
import { updateCar, type RawCar } from "../../services/cars.service";

vi.mock("../../services/cars.service", () => ({
  createCar: vi.fn(),
  updateCar: vi.fn(),
}));
vi.mock("../../services/boats.service", () => ({
  createBoat: vi.fn(),
  updateBoat: vi.fn(),
}));
vi.mock("../../services/aircrafts.service", () => ({
  createAircraft: vi.fn(),
  updateAircraft: vi.fn(),
}));
vi.mock("../../store/authStateManager", () => ({
  useAuth: (selector: (state: unknown) => unknown) =>
    selector({
      user: { id: "specialist-1", role: "SPECIALIST", speciality: "CAR" },
    }),
}));
vi.mock("../../components/shared/XlsxImporter", () => ({
  XlsxImporter: () => null,
}));
vi.mock("../../components/shared/ImageUploader", () => ({
  ImageUploader: ({ onChange }: { onChange: (images: unknown[]) => void }) => (
    <button
      type="button"
      onClick={() =>
        onChange([{ data: "data:image/png;base64,dGVzdA==", is_primary: true }])
      }
    >
      Adicionar imagem de teste
    </button>
  ),
}));

const car: RawCar = {
  id: "car-1",
  marca: "Porsche",
  modelo: "911",
  identificador: "P-911",
  ano: 2024,
  estado: "novo",
  valor: "1500000",
  currency: "BRL",
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};

beforeEach(() => {
  vi.spyOn(window, "alert").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function ListProbe() {
  const location = useLocation();
  return <p data-testid="lista">{location.pathname + location.search}</p>;
}

function renderForm(
  form: ReactNode,
  state?: unknown,
  listPath = "/specialist/products",
) {
  render(
    <MemoryRouter initialEntries={[{ pathname: "/form", state }]}>
      <Routes>
        <Route path="/form" element={form} />
        <Route path={listPath} element={<ListProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProductForm — volta para a lista", () => {
  it("salvar a edição volta para a página e a busca de onde veio", async () => {
    vi.mocked(updateCar).mockResolvedValueOnce(car as never);
    renderForm(
      <ProductForm
        mode="edit"
        productType="CAR"
        productId={car.id}
        productData={car}
      />,
      productsListReturnState("?q=porsche&page=3"),
    );

    fireEvent.click(screen.getByText("Adicionar imagem de teste"));
    fireEvent.click(screen.getByRole("button", { name: "Salvar Alterações" }));

    await waitFor(() =>
      expect(screen.getByTestId("lista").textContent).toBe(
        "/specialist/products?q=porsche&page=3",
      ),
    );
    expect(updateCar).toHaveBeenCalledWith(car.id, expect.any(Object));
  });

  it("cancelar volta para a página e a busca de onde veio", () => {
    renderForm(
      <ProductForm mode="create" productType="CAR" />,
      productsListReturnState("?q=porsche&page=3"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByTestId("lista").textContent).toBe(
      "/specialist/products?q=porsche&page=3",
    );
  });

  it("sem estado de origem, cancelar volta para a lista padrão", () => {
    renderForm(<ProductForm mode="create" productType="CAR" />);

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByTestId("lista").textContent).toBe(
      "/specialist/products",
    );
  });

  it("na jornada do admin, cancelar continua voltando para a lista da jornada", () => {
    renderForm(
      <AdminSpecialistJourneyProvider
        value={{
          specialist: { id: "specialist-1", speciality: "CAR" } as never,
          targetSpecialistId: "specialist-1",
        }}
      >
        <ProductForm mode="create" productType="CAR" />
      </AdminSpecialistJourneyProvider>,
      undefined,
      "/admin/journey/products",
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByTestId("lista").textContent).toBe(
      "/admin/journey/products",
    );
  });

  it("aberto pela lista geral do admin, cancelar volta para ela com os filtros", () => {
    const returnTo = "/admin/products?type=CAR&status=inactive&page=2";
    renderForm(
      <AdminSpecialistJourneyProvider
        value={{
          specialist: { id: "specialist-1", speciality: "CAR" } as never,
          targetSpecialistId: "specialist-1",
          returnTo,
        }}
      >
        <ProductForm mode="create" productType="CAR" />
      </AdminSpecialistJourneyProvider>,
      undefined,
      "/admin/products",
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByTestId("lista").textContent).toBe(returnTo);
  });
});
