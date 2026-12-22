import { describe, expect, it } from "vitest";
import { getBrandHomeLabel, getBrandHomeRoute } from "./roleUtils";

describe("getBrandHomeRoute", () => {
  it("envia visitantes para a página inicial da plataforma", () => {
    expect(getBrandHomeRoute(undefined)).toBe("/");
    expect(getBrandHomeRoute(null)).toBe("/");
    expect(getBrandHomeRoute(null, null)).toBe("/");
  });

  it("envia visitantes de um escritório para a página do escritório", () => {
    expect(getBrandHomeRoute(null, "axbr")).toBe("/i/axbr");
    expect(getBrandHomeRoute(undefined, "meu escritório")).toBe(
      "/i/meu%20escrit%C3%B3rio",
    );
  });

  it("ignora o escritório do whitelabel quando há usuário autenticado", () => {
    expect(getBrandHomeRoute("CUSTOMER", "axbr")).toBe("/customer/home");
  });

  it("envia cada papel autenticado para sua página inicial", () => {
    expect(getBrandHomeRoute("CUSTOMER")).toBe("/customer/home");
    expect(getBrandHomeRoute("CONSULTANT")).toBe("/consultant/dashboard");
    expect(getBrandHomeRoute("SPECIALIST")).toBe("/specialist/dashboard");
    expect(getBrandHomeRoute("ADMIN")).toBe("/admin/dashboard");
    expect(getBrandHomeRoute("OFFICE")).toBe("/office/dashboard");
  });
});

describe("getBrandHomeLabel", () => {
  it("inclui a marca exibida no nome acessível do link", () => {
    expect(getBrandHomeLabel("AXBR Investimentos")).toBe(
      "Ir para o início — AXBR Investimentos",
    );
  });
});
