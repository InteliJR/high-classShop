// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useActiveProductSearch } from "./useActiveProductSearch";
import { getActiveProductsPage } from "../services/product-search.service";
import type { PaginationMeta, Product } from "../types/types";

vi.mock("../services/product-search.service", () => ({
  getActiveProductsPage: vi.fn(),
}));

const getPage = vi.mocked(getActiveProductsPage);

function product(id: string, modelo = id): Product {
  return {
    id,
    marca: "Azimut",
    modelo,
    valor: 1000,
    currency: "BRL",
    ano: 2020,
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
      per_page: 2,
      total: products.length,
      total_pages: 1,
      has_next: false,
      has_prev: false,
      ...pagination,
    } as PaginationMeta,
  };
}

type Props = Parameters<typeof useActiveProductSearch>[0];

function renderSearch(initial: Props) {
  return renderHook((props: Props) => useActiveProductSearch(props), {
    initialProps: initial,
  });
}

describe("useActiveProductSearch", () => {
  beforeEach(() => {
    getPage.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("busca a primeira página de ativos do especialista e carrega mais", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([product("p1"), product("p2")], {
          total: 3,
          total_pages: 2,
          has_next: true,
        }),
      )
      // p2 repetido com o mesmo total: um produto criado e outro desativado
      // entre as páginas empurram a lista.
      .mockResolvedValueOnce(
        pageResult([product("p2"), product("p3")], {
          current_page: 2,
          total: 3,
          total_pages: 2,
          has_next: false,
        }),
      );

    const { result } = renderSearch({
      productType: "BOAT",
      specialistId: "spec-1",
      perPage: 2,
    });

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.products).toHaveLength(2));
    expect(getPage).toHaveBeenCalledWith("BOAT", {
      page: 1,
      perPage: 2,
      search: "",
      specialistId: "spec-1",
    });
    expect(result.current.total).toBe(3);
    expect(result.current.hasMore).toBe(true);

    act(() => result.current.loadMore());

    await waitFor(() =>
      expect(result.current.products.map((p) => p.id)).toEqual([
        "p1",
        "p2",
        "p3",
      ]),
    );
    expect(getPage).toHaveBeenLastCalledWith("BOAT", {
      page: 2,
      perPage: 2,
      search: "",
      specialistId: "spec-1",
    });
    expect(result.current.hasMore).toBe(false);
  });

  it("recomeça da primeira página se o total mudar ao carregar mais", async () => {
    getPage
      .mockResolvedValueOnce(
        pageResult([product("p1"), product("p2")], {
          total: 3,
          total_pages: 2,
          has_next: true,
        }),
      )
      // p0 foi criado: a página 2 já veio deslocada.
      .mockResolvedValueOnce(
        pageResult([product("p2"), product("p3")], {
          current_page: 2,
          total: 4,
          total_pages: 2,
          has_next: false,
        }),
      )
      .mockResolvedValueOnce(
        pageResult([product("p0"), product("p1")], {
          total: 4,
          total_pages: 2,
          has_next: true,
        }),
      );

    const { result } = renderSearch({ productType: "BOAT", perPage: 2 });
    await waitFor(() => expect(result.current.products).toHaveLength(2));

    act(() => result.current.loadMore());

    await waitFor(() =>
      expect(result.current.products.map((p) => p.id)).toEqual(["p0", "p1"]),
    );
    expect(getPage).toHaveBeenCalledTimes(3);
    expect(getPage).toHaveBeenLastCalledWith(
      "BOAT",
      expect.objectContaining({ page: 1 }),
    );
    expect(result.current.total).toBe(4);
    expect(result.current.hasMore).toBe(true);
  });

  it("aplica a busca com debounce e recomeça da primeira página", async () => {
    getPage
      .mockResolvedValueOnce(pageResult([product("p1")], { has_next: true }))
      .mockResolvedValueOnce(pageResult([product("antigo", "Flybridge")]));

    const { result } = renderSearch({ productType: "BOAT", perPage: 2 });
    await waitFor(() => expect(result.current.products).toHaveLength(1));

    act(() => result.current.setSearchInput("  fly "));
    expect(result.current.searchPending).toBe(true);

    await waitFor(() =>
      expect(result.current.products[0]?.id).toBe("antigo"),
    );
    expect(getPage).toHaveBeenCalledTimes(2);
    expect(getPage).toHaveBeenLastCalledWith("BOAT", {
      page: 1,
      perPage: 2,
      search: "fly",
      specialistId: undefined,
    });
    expect(result.current.searchPending).toBe(false);
  });

  it("ignora resposta antiga que chega depois da busca mais recente", async () => {
    let resolveFirst: (value: ReturnType<typeof pageResult>) => void =
      () => {};
    getPage
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValueOnce(pageResult([product("novo")]));

    const { result } = renderSearch({ productType: "CAR", perPage: 2 });
    act(() => result.current.setSearchInput("novo"));

    await waitFor(() => expect(result.current.products[0]?.id).toBe("novo"));

    await act(async () => {
      resolveFirst(pageResult([product("velho")]));
    });

    expect(result.current.products.map((p) => p.id)).toEqual(["novo"]);
    expect(result.current.loading).toBe(false);
  });

  it("não carrega mais enquanto a busca digitada não foi aplicada", async () => {
    getPage.mockResolvedValue(
      pageResult([product("p1")], { has_next: true, total: 5 }),
    );

    const { result } = renderSearch({ productType: "CAR", perPage: 1 });
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    act(() => result.current.setSearchInput("x"));
    act(() => result.current.loadMore());

    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it("esconde o carregar mais enquanto uma busca nova não volta", async () => {
    let resolveSearch!: (value: ReturnType<typeof pageResult>) => void;
    getPage
      .mockResolvedValueOnce(
        pageResult([product("p1")], { has_next: true, total: 5 }),
      )
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveSearch = resolve)),
      );

    const { result } = renderSearch({ productType: "CAR", perPage: 1 });
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    act(() => result.current.setSearchInput("x"));
    // Ainda no debounce: o has_next é do termo anterior.
    expect(result.current.hasMore).toBe(false);

    await waitFor(() => expect(getPage).toHaveBeenCalledTimes(2));
    expect(result.current.hasMore).toBe(false);
    // A lista anterior continua disponível enquanto a busca carrega.
    expect(result.current.products.map((p) => p.id)).toEqual(["p1"]);

    await act(async () => {
      resolveSearch(
        pageResult([product("x1")], { has_next: true, total: 3 }),
      );
    });
    expect(result.current.hasMore).toBe(true);
  });

  it("desativado ou sem categoria não chama a API e limpa a lista", async () => {
    getPage.mockResolvedValue(pageResult([product("p1")]));

    const { result, rerender } = renderSearch({
      productType: null,
      perPage: 2,
    });
    expect(result.current.loading).toBe(false);
    expect(getPage).not.toHaveBeenCalled();

    rerender({ productType: "AIRCRAFT", perPage: 2 });
    await waitFor(() => expect(result.current.products).toHaveLength(1));

    rerender({ productType: "AIRCRAFT", perPage: 2, enabled: false });
    await waitFor(() => expect(result.current.products).toHaveLength(0));
    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it("expõe a mensagem de erro e permite tentar de novo", async () => {
    getPage
      .mockRejectedValueOnce({ friendlyMessage: "Servidor indisponível" })
      .mockResolvedValueOnce(pageResult([product("p1")]));

    const { result } = renderSearch({ productType: "CAR", perPage: 2 });
    await waitFor(() =>
      expect(result.current.error).toBe("Servidor indisponível"),
    );
    expect(result.current.loading).toBe(false);

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.products).toHaveLength(1));
    expect(result.current.error).toBeNull();
  });
});
