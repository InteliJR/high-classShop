// frontend/src/store/whitelabelStore.ts
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { CompanyBranding } from "../types/types";

// O escritório escolhido em /i/:slug fica na sessionStorage da aba (#281):
// se o cliente recarrega antes de terminar o cadastro, o RegisterPage ainda
// manda o company_slug e o cliente continua vinculado ao escritório.
interface WhitelabelState {
  company: CompanyBranding | null;
  setCompany: (c: CompanyBranding | null) => void;
}

export const useWhitelabel = create<WhitelabelState>()(
  persist(
    (set) => ({
      company: null,
      setCompany: (company) => set({ company }),
    }),
    {
      name: "whitelabel-company",
      storage: createJSONStorage(() => sessionStorage),
      partialize: (state) => ({ company: state.company }),
    },
  ),
);
