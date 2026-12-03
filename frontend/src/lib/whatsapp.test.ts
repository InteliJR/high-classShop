import { describe, expect, it } from "vitest";
import { formatPhone } from "../utils/mask";
import { buildWhatsAppHref } from "./whatsapp";

describe("WhatsApp contact links", () => {
  it.each([
    ["(11) 98765-4321", "5511987654321"],
    ["11987654321", "5511987654321"],
    ["+55 11 98765-4321", "5511987654321"],
    ["+5511987654321", "5511987654321"],
    ["5511987654321", "5511987654321"],
    ["(11) 3456-7890", "551134567890"],
    ["1134567890", "551134567890"],
    ["55 11 3456-7890", "551134567890"],
    ["551134567890", "551134567890"],
    ["(55) 98765-4321", "5555987654321"],
    ["  11 98765-4321  ", "5511987654321"],
  ])("normalizes Brazilian contact %s", (phone, digits) => {
    expect(buildWhatsAppHref(phone)).toBe(`https://wa.me/${digits}`);
  });

  it.each([
    "",
    "123",
    "abc",
    "ramal 42",
    "+1 234 567 89012",
    // "+" com outro código de país: antes virava wa.me/5514155550100
    "+1 415 555 0100",
    "+55 98765-4321",
    "551198765432100",
    "123456789012",
  ])("does not link invalid contact %j", (phone) => {
    expect(buildWhatsAppHref(phone)).toBeNull();
  });

  it.each(["11987654321", "5511987654321", "+55 (11) 3456-7890"])(
    "links to the same number that is displayed for %s",
    (phone) => {
      const href = buildWhatsAppHref(phone)!;
      expect(href.replace("https://wa.me/55", "")).toBe(
        formatPhone(phone).replace(/\D/g, ""),
      );
    },
  );
});
