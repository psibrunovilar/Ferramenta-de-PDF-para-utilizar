/**
 * Resolução de caminho dos arquivos publicados com o site.
 *
 * O site pode morar na raiz de um domínio ou numa subpasta (é o caso do GitHub
 * Pages de projeto), então nada aqui começa com "/": o caminho é resolvido a
 * partir do endereço da própria página.
 *
 * Os verificadores rodam em Node, sem página. Ali o caminho aponta para a pasta
 * `dist/` do repositório, que é onde o build grava os mesmos arquivos.
 */
export function recursoDoSite(caminho: string): string {
  const base = typeof document === "undefined" ? undefined : document.baseURI;
  if (base) return new URL(caminho, base).href;
  return new URL(`../../dist/${caminho}`, import.meta.url).href;
}
