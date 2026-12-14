import type { UserRole } from "../types/types";

/**
 * Returns the default dashboard route based on user role
 */
export function getRoleBasedRoute(role: UserRole): string {
  switch (role) {
    case 'ADMIN':
      return '/admin/dashboard';
    case 'CONSULTANT':
      return '/consultant/dashboard';
    case 'SPECIALIST':
      return '/specialist/dashboard';
    case 'CUSTOMER':
      return '/customer/home';
    case 'OFFICE':
      return '/office/dashboard';
    default:
      return '/customer/home';
  }
}

/**
 * Accessible name for the logo link: destination plus the brand shown, since
 * the link's aria-label replaces the image's alt text.
 */
export function getBrandHomeLabel(brandName: string): string {
  return `Ir para o início — ${brandName}`;
}

/**
 * Returns the destination used when the platform or white-label logo is selected.
 * Visitors go to the home page: the office page (`/i/:slug`) when browsing under
 * an office's brand, otherwise the platform landing (`/`).
 */
export function getBrandHomeRoute(
  role: UserRole | null | undefined,
  whitelabelSlug?: string | null,
): string {
  if (role != null) return getRoleBasedRoute(role);
  return whitelabelSlug ? `/i/${encodeURIComponent(whitelabelSlug)}` : "/";
}
