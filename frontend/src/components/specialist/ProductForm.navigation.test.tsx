// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProductForm from "./ProductForm";
import { productsListReturnState } from "../../lib/products-list-return";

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
  ImageUploader: () => null,
}));

afterEach(cleanup);

function ListProbe() {
  const location = useLocation();
  return <p data-testid="lista">{location.pathname + location.search}</p>;
}

function renderForm(state?: unknown) {
  render(
    <MemoryRouter
      initialEntries={[{ pathname: "/specialist/products/new", state }]}
    >
      <Routes>
        <Route
          path="/specialist/products/new"
          element={<ProductForm mode="create" productType="CAR" />}
        />
        <Route path="/specialist/products" element={<ListProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProductForm — volta para a lista", () => {
  it("cancelar volta para a página e a busca de onde veio", () => {
    renderForm(productsListReturnState("?q=porsche&page=3"));

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByTestId("lista").textContent).toBe(
      "/specialist/products?q=porsche&page=3",
    );
  });

  it("sem estado de origem, cancelar volta para a lista padrão", () => {
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(screen.getByTestId("lista").textContent).toBe(
      "/specialist/products",
    );
  });
});
