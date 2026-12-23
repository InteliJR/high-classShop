import { describe, expect, it } from "vitest";
import {
  productsListReturnState,
  productsListRoute,
} from "./products-list-return";

describe("productsListRoute", () => {
  it("anexa a query da lista guardada no estado de navegação", () => {
    expect(
      productsListRoute(
        "/specialist/products",
        productsListReturnState("?page=2&q=bmw"),
      ),
    ).toBe("/specialist/products?page=2&q=bmw");
  });

  it("usa a rota base quando o estado não tem query válida", () => {
    expect(productsListRoute("/specialist/products", null)).toBe(
      "/specialist/products",
    );
    expect(productsListRoute("/specialist/products", { other: 1 })).toBe(
      "/specialist/products",
    );
    expect(
      productsListRoute(
        "/specialist/products",
        productsListReturnState("//evil.com"),
      ),
    ).toBe("/specialist/products");
    expect(
      productsListRoute("/specialist/products", productsListReturnState("?")),
    ).toBe("/specialist/products");
  });
});
