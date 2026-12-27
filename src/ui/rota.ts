/**
 * Leitura do fragmento da URL (`#/juntar`).
 *
 * O fragmento nunca é enviado ao servidor, então nem a hospedagem fica sabendo
 * qual ferramenta foi aberta.
 */

/** Ferramenta pedida, sem barras. Vazio quando é a página inicial. */
export function lerRota(hash: string = window.location.hash): string {
  return hash.replace(/^#\/?/, "").split("?")[0].trim();
}

export function montarHash(slug: string): string {
  return `#/${slug}`;
}
