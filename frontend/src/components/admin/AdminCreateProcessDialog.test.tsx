// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminCreateProcessDialog from "./AdminCreateProcessDialog";
import { getAdminClientOptions } from "../../services/admin-specialist-journey.service";
import { getActiveProductsPage } from "../../services/product-search.service";
import { createProcess } from "../../services/processes.service";
import type { PaginationMeta, Product } from "../../types/types";

vi.mock("../../contexts/AdminSpecialistJourneyContext", () => ({
  useAdminSpecialistJourney: () => ({
    targetSpecialistId: "specialist-1",
    specialist: { id: "specialist-1", name: "Ana", speciality: "CAR" },
  }),
}));

vi.mock("../../services/admin-specialist-journey.service", () => ({
  getAdminClientOptions: vi.fn(),
}));

vi.mock("../../services/product-search.service", () => ({
  getActiveProductsPage: vi.fn(),
}));

vi.mock("../../services/processes.service", () => ({
  createProcess: vi.fn(),
}));

const getPage = vi.mocked(getActiveProductsPage);

function car(id: string, modelo: string, ano = 2024): Product {
  return {
    id,
    marca: "Porsche",
    modelo,
    ano,
    valor: 500000,
    currency: "BRL",
  };
}

function pageResult(
  products: Product[],
  pagination: Partial<PaginationMeta> = {},
) {
  return {
    products,
    pagination: {
      current_page: 1,
      per_page: 50,
      total: products.length,
      total_pages: 1,
      has_next: false,
      has_prev: false,
      ...pagination,
    } as PaginationMeta,
  };
}

function renderDialog() {
  const onCreated = vi.fn();
  render(
    <AdminCreateProcessDialog open onClose={vi.fn()} onCreated={onCreated} />,
  );
  return { onCreated };
}

describe("AdminCreateProcessDialog", () => {
  beforeEach(() => {
    getPage.mockReset();
    vi.mocked(getAdminClientOptions).mockReset().mockResolvedValue([
      { id: "client-1", name: "Bia", surname: "Lima", email: "bia@x.com" },
    ]);
    vi.mocked(createProcess).mockReset().mockResolvedValue({} as never);
  });

  afterEach(() => {
    cleanup();
  });

  it("desabilita o select enquanto os produtos carregam, como a calculadora", async () => {
    let resolveFirst!: (value: ReturnType<typeof pageResult>) => void;
    getPage.mockImplementationOnce(
      () => new Promise((resolve) => (resolveFirst = resolve)),
    );

    renderDialog();

    const select = (await screen.findByLabelText(
      "Produto (opcional para consultoria)",
    )) as HTMLSelectElement;
    await waitFor(() => expect(getPage).toHaveBeenCalledTimes(1));
    expect(select.disabled).toBe(true);

    resolveFirst(pageResult([car("c1", "911")]));

    await waitFor(() => expect(select.disabled).toBe(false));
  });

  it("lista só ativos do especialista, busca no servidor e cria com o produto achado", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([car("c1", "911"), car("c2", "Cayenne")], {
          total: 130,
          total_pages: 3,
          has_next: true,
        }),
      )
      .mockResolvedValueOnce(pageResult([car("c-old", "Boxster", 2009)]))
      .mockResolvedValueOnce(pageResult([car("c3", "Macan")]));

    const { onCreated } = renderDialog();

    expect(
      await screen.findByText("Mostrando 2 de 130 produtos ativos"),
    ).toBeTruthy();
    expect(getPage).toHaveBeenCalledWith("CAR", {
      page: 1,
      perPage: 50,
      search: "",
      specialistId: "specialist-1",
    });
    expect(screen.getByRole("button", { name: "Carregar mais" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Buscar produto"), {
      target: { value: "2009" },
    });
    await screen.findByRole("option", { name: "Porsche Boxster · 2009" });
    expect(getPage).toHaveBeenLastCalledWith("CAR", {
      page: 1,
      perPage: 50,
      search: "2009",
      specialistId: "specialist-1",
    });

    fireEvent.change(screen.getByLabelText("Produto (opcional para consultoria)"), {
      target: { value: "c-old" },
    });

    // Uma busca nova que não traz o produto escolhido não o tira do select.
    fireEvent.change(screen.getByLabelText("Buscar produto"), {
      target: { value: "Macan" },
    });
    await screen.findByRole("option", { name: "Porsche Macan · 2024" });
    expect(
      screen.getByRole("option", { name: "Porsche Boxster · 2009" }),
    ).toBeTruthy();
    expect(
      (
        screen.getByLabelText(
          "Produto (opcional para consultoria)",
        ) as HTMLSelectElement
      ).value,
    ).toBe("c-old");

    await screen.findByRole("option", { name: /Bia Lima/ });
    fireEvent.change(screen.getByLabelText("Cliente"), {
      target: { value: "client-1" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Criar processo e agendamento" }),
    );

    await waitFor(() =>
      expect(createProcess).toHaveBeenCalledWith({
        client_id: "client-1",
        specialist_id: "specialist-1",
        product_id: "c-old",
        product_type: "CAR",
        notes: undefined,
      }),
    );
    expect(onCreated).toHaveBeenCalled();
  });

  it("carrega mais produtos ativos no select", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([car("c1", "911")], { total: 2, has_next: true }),
      )
      .mockResolvedValueOnce(
        pageResult([car("c2", "Cayenne")], {
          current_page: 2,
          total: 2,
          has_next: false,
        }),
      );

    renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));

    expect(
      await screen.findByRole("option", { name: "Porsche Cayenne · 2024" }),
    ).toBeTruthy();
    expect(screen.getByText("Mostrando 2 de 2 produtos ativos")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });
});
