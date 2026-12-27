/** Geometria de tabelas: linhas horizontais e verticais que formam uma grade. */

/** Linha reta. Quase sempre uma das dimensões tem tamanho zero. */
export interface Reta { x0: number; y0: number; x1: number; y1: number }

/** Junta valores próximos num só, em ordem crescente. */
export function posicoes(valores: number[], TOQUE = 3): number[] {
  const saida: number[] = [];
  for (const v of [...valores].sort((a, b) => a - b)) {
    if (saida.length === 0 || v - saida[saida.length - 1] > TOQUE) saida.push(v);
  }
  return saida;
}

/** Conjuntos de linhas que se tocam: cada um é uma grade candidata a tabela. */
export function gradesDe(hs: Reta[], vs: Reta[], TOQUE: number) {
  const pai = Array.from({ length: hs.length + vs.length }, (_, i) => i);
  const raiz = (i: number): number => {
    while (pai[i] !== i) {
      pai[i] = pai[pai[i]];
      i = pai[i];
    }
    return i;
  };
  hs.forEach((h, i) => {
    vs.forEach((v, j) => {
      const cruza =
        v.x0 >= h.x0 - TOQUE && v.x0 <= h.x1 + TOQUE && h.y0 >= v.y0 - TOQUE && h.y0 <= v.y1 + TOQUE;
      if (cruza) pai[raiz(i)] = raiz(hs.length + j);
    });
  });
  const grupos = new Map<number, { hs: Reta[]; vs: Reta[] }>();
  const grupo = (i: number) => {
    const r = raiz(i);
    if (!grupos.has(r)) grupos.set(r, { hs: [], vs: [] });
    return grupos.get(r)!;
  };
  hs.forEach((h, i) => grupo(i).hs.push(h));
  vs.forEach((v, j) => grupo(hs.length + j).vs.push(v));
  return [...grupos.values()].filter((g) => g.hs.length >= 2 && g.vs.length >= 2);
}
