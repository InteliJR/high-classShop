import type { CompanyBranding, UserProps } from "../types/types";
import { pickReadableText } from "./contrast";

export const PLATFORM_NAME = "BMF Lux Brokerage";
export const DEFAULT_BRAND_PRIMARY = "#3C3C3C";
export const DEFAULT_BRAND_SECONDARY = "#1C1C1C";

export function getUserCompany(user: UserProps | null): CompanyBranding | null {
  return user?.company ?? user?.consultant?.company ?? null;
}

// A marca do whitelabel (/i/:slug) é só para o visitante: logado, vale a
// empresa do próprio usuário, ou a da plataforma se ele não tiver uma.
export function getActiveCompany(
  user: UserProps | null,
  whitelabelCompany: CompanyBranding | null,
): CompanyBranding | null {
  return user ? getUserCompany(user) : whitelabelCompany;
}

export function getBrandColors(company: CompanyBranding | null) {
  const primary =
    company?.primary_color ?? company?.color_identity?.[0] ?? DEFAULT_BRAND_PRIMARY;
  const secondary =
    company?.secondary_color ??
    company?.color_identity?.[1] ??
    DEFAULT_BRAND_SECONDARY;

  // Cor de texto computada por contraste WCAG para garantir legibilidade
  // mesmo quando o escritório escolhe uma cor de fundo arbitrária.
  return {
    primary,
    secondary,
    primaryFg: pickReadableText(primary),
    secondaryFg: pickReadableText(secondary),
  };
}

export function getLogoSource(logo?: string | null): string | null {
  if (!logo) return null;

  // Logos novos vivem no S3; a URL assinada chega no campo `logoUrl`.
  // Quando só temos a key, devolvemos null e quem chama deve preferir logoUrl.
  if (logo.startsWith("companies/")) return null;

  if (
    logo.startsWith("http://") ||
    logo.startsWith("https://") ||
    logo.startsWith("data:") ||
    // "/9j/" é o começo de um JPEG em base64, não um caminho.
    (logo.startsWith("/") && !logo.startsWith("/9j/"))
  ) {
    return logo;
  }

  // Base64 cru dos logos legados: o tipo sai do começo do próprio conteúdo.
  const mime = logo.startsWith("PHN2Zy") || logo.startsWith("PD94bWw")
    ? "image/svg+xml"
    : logo.startsWith("/9j/")
      ? "image/jpeg"
      : "image/png";
  return `data:${mime};base64,${logo}`;
}

// Resolve a melhor URL pra exibir um logo: prioriza logoUrl (signed S3) e cai
// no fallback de `logo` (legados em base64) preservando compatibilidade.
export function resolveCompanyLogo(
  branding?: { logoUrl?: string | null; logo?: string | null } | null,
): string | null {
  if (!branding) return null;
  return branding.logoUrl ?? getLogoSource(branding.logo);
}
