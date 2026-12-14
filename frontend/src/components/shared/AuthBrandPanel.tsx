import { Link } from "react-router-dom";
import PlatformLogo from "../../assets/logo_brokerage.png";
import { useAuth } from "../../store/authStateManager";
import { useWhitelabel } from "../../store/whitelabelStore";
import { getActiveCompany, resolveCompanyLogo, PLATFORM_NAME } from "../../utils/branding";
import { getBrandHomeRoute } from "../../utils/roleUtils";
import { cn } from "../../lib/utils";

// Painel lateral das telas de autenticação: logo da plataforma ou, em
// whitelabel, a do escritório vigente — mesma resolução usada no Header.
export default function AuthBrandPanel({ className }: { className?: string }) {
  const user = useAuth((s) => s.user);
  const whitelabelCompany = useWhitelabel((s) => s.company);
  const company = getActiveCompany(user, whitelabelCompany);
  const logo = resolveCompanyLogo(company) ?? PlatformLogo;
  const brandHomeRoute = getBrandHomeRoute(user?.role, whitelabelCompany?.slug);

  return (
    <div
      className={cn(
        "flex items-center justify-center bg-brand-primary p-8",
        className,
      )}
    >
      <Link
        to={brandHomeRoute}
        aria-label="Ir para o início"
        className="block w-full max-w-[220px] sm:max-w-[280px]"
      >
        <img
          src={logo}
          alt={company?.name ?? PLATFORM_NAME}
          className="w-full h-auto object-contain"
        />
      </Link>
    </div>
  );
}
