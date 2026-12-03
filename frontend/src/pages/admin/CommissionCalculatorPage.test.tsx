// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommissionCalculatorPage from "./CommissionCalculatorPage";
import { getActiveProductsPage } from "../../services/product-search.service";
import type { PaginationMeta, Product } from "../../types/types";

vi.mock("../../services/product-search.service", () => ({
  getActiveProductsPage: vi.fn(),
}));

vi.mock("../../services/specialists.service", () => ({
  getSpecialists: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../services/companies.service", () => ({
  getCompanies: vi.fn().mockResolvedValue([]),
}));

const getPage = vi.mocked(getActiveProductsPage);

function boat(id: string, modelo: string, valor: number): Product {
  return {
    id,
    marca: "Azimut",
    modelo,
    ano: 2020,
    valor,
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

const productSelect = () =>
  screen.getByLabelText(/^Produto/) as HTMLSelectElement;

describe("CommissionCalculatorPage", () => {
  beforeEach(() => {
    getPage.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("não busca produtos sem categoria", () => {
    render(<CommissionCalculatorPage />);
    expect(getPage).not.toHaveBeenCalled();
    expect(productSelect().disabled).toBe(true);
  });

  it("busca no servidor, carrega mais e preenche o valor do produto escolhido", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([boat("b1", "Magellano 60", 1000)], {
          total: 240,
          total_pages: 5,
          has_next: true,
        }),
      )
      .mockResolvedValueOnce(
        pageResult([boat("b2", "Grande 32", 2000)], {
          current_page: 2,
          total: 240,
          total_pages: 5,
          has_next: true,
        }),
      )
      .mockResolvedValueOnce(pageResult([boat("b-old", "Flybridge 68", 3500)]));

    render(<CommissionCalculatorPage />);
    fireEvent.change(screen.getByLabelText("Categoria do produto (opcional)"), {
      target: { value: "BOAT" },
    });

    expect(
      await screen.findByText("Mostrando 1 de 240 produtos ativos"),
    ).toBeTruthy();
    // Calculadora usa o catálogo ativo inteiro, sem filtrar especialista.
    expect(getPage).toHaveBeenCalledWith("BOAT", {
      page: 1,
      perPage: 50,
      search: "",
      specialistId: undefined,
    });

    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    expect(
      await screen.findByText("Mostrando 2 de 240 produtos ativos"),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Buscar produto"), {
      target: { value: "flybridge" },
    });
    await screen.findByRole("option", { name: /Azimut Flybridge 68/ });
    expect(getPage).toHaveBeenLastCalledWith("BOAT", {
      page: 1,
      perPage: 50,
      search: "flybridge",
      specialistId: undefined,
    });

    fireEvent.change(productSelect(), { target: { value: "b-old" } });

    expect(
      (screen.getByLabelText(/Valor de venda/) as HTMLInputElement).value,
    ).toBe("3500");
    expect(productSelect().value).toBe("b-old");
  });
});
