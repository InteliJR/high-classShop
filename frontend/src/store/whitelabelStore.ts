// frontend/src/store/whitelabelStore.ts
import { create } from "zustand";
import type { CompanyBranding } from "../types/types";
import { getCompanyBySlug } from "../services/companies.service";
import { useAuth } from "./authStateManager";

// Só o slug do escritório de /i/:slug fica na sessionStorage da aba (#281):
// se o cliente recarrega antes de terminar o cadastro, a marca é buscada de
// novo e o RegisterPage ainda manda o company_slug. A marca inteira não é
// guardada porque o logoUrl do S3 expira em 1h.
const SLUG_KEY = "whitelabel-slug";

interface WhitelabelState {
  company: CompanyBranding | null;
  setCompany: (c: CompanyBranding | null) => void;
}

export const useWhitelabel = create<WhitelabelState>((set) => ({
  company: null,
  setCompany: (company) => {
    if (company?.slug) sessionStorage.setItem(SLUG_KEY, company.slug);
    else sessionStorage.removeItem(SLUG_KEY);
    set({ company });
  },
}));

// O cadastro usa o slug salvo mesmo se a marca ainda não carregou ou a busca
// falhou: o backend resolve o escritório pelo slug.
export const getWhitelabelSlug = () => sessionStorage.getItem(SLUG_KEY);

const savedSlug = getWhitelabelSlug();
if (savedSlug) {
  getCompanyBySlug(savedSlug)
    .then((company) => {
      if (!useWhitelabel.getState().company) useWhitelabel.setState({ company });
    })
    .catch((err) => {
      // Só esquece o escritório se ele não existe mais. Uma falha de rede não
      // pode fazer o cadastro sair sem escritório.
      if (err?.response?.status === 404) sessionStorage.removeItem(SLUG_KEY);
    });
}

// Quem entra ou sai de uma conta deixa de ser visitante do escritório: a marca
// passa a vir do próprio usuário (getActiveCompany).
useAuth.subscribe((state, prev) => {
  if (state.user?.id !== prev.user?.id) useWhitelabel.getState().setCompany(null);
});
