/**
 * As opções que a tela do Organizar manda ao núcleo.
 *
 * Separado da tela para ser testado em Node contra o núcleo de verdade. A tela
 * numera as páginas a partir de 1 (é o que o usuário lê) e o núcleo, a partir
 * de 0. No código de origem a conversão faltava: remover a última página
 * apagava a PRIMEIRA e mantinha a que deveria sair, sem erro nenhum.
 */

import type { OpcoesOrganizacao } from "@/lib/ferramentas/organizar";

export interface PaginaOrganizada {
  /** Número da página no documento original, a partir de 1. */
  original: number;
  /** Giro pedido, em graus. */
  giro: number;
  removida: boolean;
}

export function opcoesDaOrganizacao(
  paginas: readonly PaginaOrganizada[],
): Pick<OpcoesOrganizacao, "ordem" | "rotacoes"> {
  const ativas = paginas.filter((p) => !p.removida);
  const rotacoes: Record<number, number> = {};
  for (const p of ativas) {
    const giro = ((p.giro % 360) + 360) % 360;
    // O núcleo procura o giro pelo índice ORIGINAL, não pela posição final.
    if (giro) rotacoes[p.original - 1] = giro;
  }
  return { ordem: ativas.map((p) => p.original - 1), rotacoes };
}
