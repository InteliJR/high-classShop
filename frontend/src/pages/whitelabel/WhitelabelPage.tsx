import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { getCompanyBySlug } from "../../services/companies.service";
import { useWhitelabel } from "../../store/whitelabelStore";
import { resolveCompanyLogo } from "../../utils/branding";
import { getBrandHomeLabel } from "../../utils/roleUtils";
import Button from "../../components/ui/button";

export default function WhitelabelPage() {
  const { slug } = useParams<{ slug: string }>();
  const setCompany = useWhitelabel((s) => s.setCompany);
  const company = useWhitelabel((s) => s.company);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!slug) return;
    let ignore = false; // ponytail: evita resposta antiga sobrescrever a mais nova ao trocar de slug
    setError(null);
    getCompanyBySlug(slug)
      .then((c) => {
        if (!ignore) setCompany(c);
      })
      .catch(() => {
        if (!ignore) {
          setCompany(null);
          setError("Escritório não encontrado.");
        }
      });
    return () => {
      ignore = true;
    };
  }, [slug, setCompany]);

  if (error) return <div className="p-8 text-status-bad">{error}</div>;
  if (!company) return <div className="p-8 text-muted">Carregando...</div>;

  const logo = resolveCompanyLogo(company);
  const backgroundUrl = company.backgroundImageUrl;

  const content = (
    <>
      {/* A página do escritório é a página inicial do visitante que chega por
          /i/:slug — a logo aponta para ela, como no Header (#293). Como o
          visitante já está aqui, o link é marcado como página atual. */}
      {logo && slug && (
        <Link
          to={`/i/${encodeURIComponent(slug)}`}
          aria-label={getBrandHomeLabel(company.name)}
          aria-current="page"
        >
          <img src={logo} alt={company.name} className="h-20 object-contain" />
        </Link>
      )}
      <h1 className="text-2xl font-semibold">{company.name}</h1>
      <p className="opacity-80 max-w-md text-center">
        Explore nosso catálogo exclusivo e crie sua conta com nosso escritório.
      </p>
      {/* "Criar conta" é o CTA do funil: é por ele que o visitante chega em
          /register ainda com a marca em memória, e o RegisterPage manda o
          company_slug que vincula o cliente a este escritório. */}
      <div className="flex flex-wrap justify-center gap-3">
        <Button onClick={() => navigate("/register")}>Criar conta</Button>
        <Button onClick={() => navigate("/catalog/cars")}>Ver catálogo</Button>
        <Button onClick={() => navigate("/login")}>Login</Button>
      </div>
    </>
  );

  // ponytail: sem imagem configurada, mantém o layout sólido original — zero regressão
  if (!backgroundUrl) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 bg-brand-primary text-brand-primary-fg p-8">
        {content}
      </div>
    );
  }

  return (
    // `isolate`: sem stacking context próprio, um filho com z-index negativo é
    // pintado ANTES do background do pai — a imagem sumiria atrás do
    // bg-brand-primary opaco. Mesma razão do isolate na LandingPage.
    <div className="relative isolate min-h-screen flex items-center justify-center p-8 overflow-hidden bg-brand-primary">
      <div className="absolute inset-0 -z-10">
        <img
          src={backgroundUrl}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover scale-110 blur-2xl brightness-75"
        />
        <div className="absolute inset-0 bg-black/20" />
      </div>
      <div className="relative flex flex-col items-center gap-6 rounded-2xl border border-white/20 bg-white/10 backdrop-blur-xl px-10 py-12 text-center text-white shadow-xl">
        {content}
      </div>
    </div>
  );
}
