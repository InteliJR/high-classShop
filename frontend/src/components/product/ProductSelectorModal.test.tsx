// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductSelectorModal from "./ProductSelectorModal";
import { getActiveProductsPage } from "../../services/product-search.service";
import {
  assignProductToProcess,
  type Process,
} from "../../services/processes.service";
import type { PaginationMeta, Product } from "../../types/types";

vi.mock("../../services/product-search.service", () => ({
  getActiveProductsPage: vi.fn(),
}));

vi.mock("../../services/processes.service", () => ({
  assignProductToProcess: vi.fn(),
}));

const getPage = vi.mocked(getActiveProductsPage);

function boat(id: string, modelo: string, ano = 2024): Product {
  return {
    id,
    marca: "Azimut",
    modelo,
    ano,
    valor: 1000000,
    currency: "BRL",
    imageUrl: "",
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
      per_page: 20,
      total: products.length,
      total_pages: 1,
      has_next: false,
      has_prev: false,
      ...pagination,
    } as PaginationMeta,
  };
}

function renderModal() {
  return render(
    <MemoryRouter>
      <ProductSelectorModal
        isOpen
        onClose={vi.fn()}
        process={{ id: "proc-1" } as Process}
        specialistId="spec-1"
        specialistSpeciality="BOAT"
      />
    </MemoryRouter>,
  );
}

describe("ProductSelectorModal", () => {
  beforeEach(() => {
    getPage.mockReset();
    vi.mocked(assignProductToProcess).mockReset().mockResolvedValue(
      undefined as never,
    );
  });

  afterEach(() => {
    cleanup();
  });

  it("pagina os produtos ativos do especialista e vincula um item da 2ª página", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([boat("b1", "Magellano 60"), boat("b2", "S7")], {
          total: 121,
          total_pages: 7,
          has_next: true,
        }),
      )
      .mockResolvedValueOnce(
        pageResult([boat("b-old", "Flybridge 68", 2012)], {
          current_page: 2,
          total: 121,
          total_pages: 7,
          has_next: true,
        }),
      );

    renderModal();

    expect(await screen.findByText("Azimut Magellano 60")).toBeTruthy();
    expect(getPage).toHaveBeenCalledWith("BOAT", {
      page: 1,
      perPage: 20,
      search: "",
      specialistId: "spec-1",
    });
    expect(screen.getByText("Mostrando 2 de 121 produtos ativos")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));

    fireEvent.click(await screen.findByText("Azimut Flybridge 68"));
    expect(getPage).toHaveBeenLastCalledWith("BOAT", {
      page: 2,
      perPage: 20,
      search: "",
      specialistId: "spec-1",
    });
    expect(screen.getByText("Mostrando 3 de 121 produtos ativos")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Confirmar Seleção" }));

    await waitFor(() =>
      expect(assignProductToProcess).toHaveBeenCalledWith(
        "proc-1",
        "BOAT",
        "b-old",
      ),
    );
  });

  it("busca no servidor e acha produto que não estava carregado", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([boat("b1", "Magellano 60")], {
          total: 121,
          has_next: true,
        }),
      )
      .mockResolvedValueOnce(pageResult([boat("b-old", "Flybridge 68", 2012)]));

    renderModal();
    await screen.findByText("Azimut Magellano 60");

    fireEvent.change(screen.getByLabelText("Buscar produtos"), {
      target: { value: " 2012 " },
    });

    expect(await screen.findByText("Azimut Flybridge 68")).toBeTruthy();
    expect(getPage).toHaveBeenCalledTimes(2);
    expect(getPage).toHaveBeenLastCalledWith("BOAT", {
      page: 1,
      perPage: 20,
      search: "2012",
      specialistId: "spec-1",
    });
    expect(screen.queryByText("Azimut Magellano 60")).toBeNull();
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  it("mantém o produto escolhido quando uma busca nova não o traz", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([boat("b1", "Magellano 60")], { total: 121, has_next: true }),
      )
      .mockResolvedValueOnce(pageResult([boat("b-old", "Flybridge 68", 2012)]));

    renderModal();
    fireEvent.click(await screen.findByText("Azimut Magellano 60"));

    fireEvent.change(screen.getByLabelText("Buscar produtos"), {
      target: { value: "2012" },
    });

    expect(await screen.findByText("Azimut Flybridge 68")).toBeTruthy();
    // Na lista e no resumo da seleção, no rodapé.
    expect(screen.getAllByText("Azimut Magellano 60")).toHaveLength(2);
    // O contador fala só do resultado da busca, não do item fixado.
    expect(screen.getByText("Mostrando 1 de 1 produto ativo")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Confirmar Seleção" }));

    await waitFor(() =>
      expect(assignProductToProcess).toHaveBeenCalledWith(
        "proc-1",
        "BOAT",
        "b1",
      ),
    );
  });

  it("mantém a lista na tela enquanto uma busca nova carrega", async () => {
    let resolveSearch!: (value: ReturnType<typeof pageResult>) => void;
    getPage
      .mockResolvedValueOnce(
        pageResult([boat("b1", "Magellano 60")], { total: 121, has_next: true }),
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveSearch = resolve)),
      );

    renderModal();
    await screen.findByText("Azimut Magellano 60");

    fireEvent.change(screen.getByLabelText("Buscar produtos"), {
      target: { value: "2012" },
    });

    expect(await screen.findByText("Buscando...")).toBeTruthy();
    expect(screen.getByText("Azimut Magellano 60")).toBeTruthy();
    expect(screen.queryByText("Carregando seus produtos...")).toBeNull();
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();

    resolveSearch(pageResult([boat("b-old", "Flybridge 68", 2012)]));

    expect(await screen.findByText("Azimut Flybridge 68")).toBeTruthy();
    expect(screen.queryByText("Buscando...")).toBeNull();
  });

  it("avisa quando a busca não encontra produtos ativos", async () => {
    getPage
      .mockResolvedValueOnce(pageResult([boat("b1", "Magellano 60")]))
      .mockResolvedValueOnce(pageResult([]));

    renderModal();
    await screen.findByText("Azimut Magellano 60");

    fireEvent.change(screen.getByLabelText("Buscar produtos"), {
      target: { value: "Ferretti" },
    });

    expect(
      await screen.findByText("Nenhum produto encontrado com este termo"),
    ).toBeTruthy();
  });

  it("mostra erro de carregamento e permite tentar de novo", async () => {
    getPage
      .mockRejectedValueOnce({ friendlyMessage: "Servidor indisponível" })
      .mockResolvedValueOnce(pageResult([boat("b1", "Magellano 60")]));

    renderModal();

    expect(await screen.findByText("Servidor indisponível")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar Novamente" }));
    expect(await screen.findByText("Azimut Magellano 60")).toBeTruthy();
  });
});
