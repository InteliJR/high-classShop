// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Catalog from "./CatalogPage";
import { getCars } from "../../services/cars.service";

vi.mock("../../services/cars.service", () => ({ getCars: vi.fn() }));
vi.mock("../../services/boats.service", () => ({ getBoats: vi.fn() }));
vi.mock("../../services/aircrafts.service", () => ({ getAircrafts: vi.fn() }));

const emptyPage = {
  cars: [],
  pagination: {
    current_page: 1,
    total_pages: 0,
    total: 0,
    has_next: false,
    has_prev: false,
  },
};

function renderCatalog() {
  return render(
    <MemoryRouter initialEntries={["/catalog/cars"]}>
      <Routes>
        <Route path="/catalog/:category" element={<Catalog />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function applyFilter(fill: (user: ReturnType<typeof userEvent.setup>) => Promise<void>) {
  const user = userEvent.setup();
  renderCatalog();
  await user.click(await screen.findByRole("button", { name: /filtro/i }));
  await fill(user);
  await user.click(screen.getByRole("button", { name: "Aplicar" }));
  await waitFor(() => expect(getCars).toHaveBeenCalledTimes(2));
  return vi.mocked(getCars).mock.calls[1][2];
}

// #272: sem cotação, a faixa de preço só compara produtos na mesma moeda.
describe("Catalog — filtro de preço e moeda", () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.mocked(getCars).mockReset().mockResolvedValue(emptyPage as never);
  });

  it("faixa de preço sem trocar a moeda filtra em BRL", async () => {
    const filters = await applyFilter(async (user) => {
      await user.type(screen.getByLabelText("Preço máximo"), "1000000");
    });
    expect(filters).toMatchObject({ preco_max: 1000000, currency: "BRL" });
  });

  it("faixa de preço em dólar manda USD", async () => {
    const filters = await applyFilter(async (user) => {
      await user.selectOptions(screen.getByLabelText("Moeda do preço"), "USD");
      expect(
        screen.getByLabelText("Preço mínimo").getAttribute("placeholder"),
      ).toBe("US$");
      await user.type(screen.getByLabelText("Preço mínimo"), "300000");
    });
    expect(filters).toMatchObject({ preco_min: 300000, currency: "USD" });
  });

  it("sem faixa de preço a moeda não filtra", async () => {
    const filters = await applyFilter(async (user) => {
      await user.selectOptions(screen.getByLabelText("Moeda do preço"), "USD");
      await user.type(screen.getByLabelText("Marca"), "Ferrari");
    });
    expect(filters).toMatchObject({ marca: "Ferrari" });
    expect(filters?.currency).toBeUndefined();
  });
});
