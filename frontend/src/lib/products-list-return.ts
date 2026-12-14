// Estado de navegação que a Gestão de Produtos manda para o formulário de
// produto: a query da lista (?page=&q=) para o formulário devolver o usuário
// à mesma página e busca ao salvar ou cancelar (#273).
const KEY = "productsListSearch";

export function productsListReturnState(search: string) {
  return { [KEY]: search };
}

export function productsListRoute(baseRoute: string, state: unknown): string {
  const search = (state as Record<string, unknown> | null)?.[KEY];
  return typeof search === "string" && /^\?./.test(search)
    ? `${baseRoute}${search}`
    : baseRoute;
}
