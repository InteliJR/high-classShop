import type { UserRole } from "../types/types";

/**
 * Os e-mails transacionais linkam para `/processes/:processId`, uma rota neutra
 * (o backend não sabe o papel de quem recebe). Aqui ela vira a página de
 * processos do papel do usuário logado.
 */
export function processPathForRole(role: UserRole, processId: string): string {
  switch (role) {
    case "CUSTOMER":
      return "/customer/processes";
    case "SPECIALIST":
      return "/specialist/processes";
    case "CONSULTANT":
      return processId
        ? `/consultant/processes/${encodeURIComponent(processId)}`
        : "/consultant/processes";
    case "OFFICE":
      return "/office/processes";
    case "ADMIN":
      return "/admin/journey/processes";
    default:
      return "/login";
  }
}
