/**
 * Acha e apaga as linhas retas de uma página digitalizada.
 *
 * Borda de tabela atrapalha o OCR: ele lê a grade como letra e perde linhas
 * inteiras do quadro. Apagadas antes da leitura, o texto sai limpo; e a posição
 * delas serve para remontar a tabela depois.
 *
 * Trabalha sobre os pixels (RGBA), sem canvas, para ser testável em Node.
 */

import { gradesDe, posicoes, type Reta } from "./grades";

export type LinhaDaImagem = Reta;

/**
 * Colunas das tabelas da página, para o OCR ler uma de cada vez.
 *
 * Numa célula de duas linhas ao lado de um número centralizado na altura, o OCR
 * mistura as três e perde palavras. Coluna a coluna isso não acontece. Só conta
 * a divisória que vai de ponta a ponta: cortar uma célula mesclada partiria o
 * texto dela.
 */
export function colunasDasTabelas(linhas: { horizontais: Reta[]; verticais: Reta[] }, dpi: number): Reta[] {
  const folga = Math.round(dpi * 0.08);
  return gradesDe(linhas.horizontais, linhas.verticais, folga).flatMap(({ hs, vs }) => {
    const y0 = Math.min(...hs.map((h) => h.y0), ...vs.map((v) => v.y0));
    const y1 = Math.max(...hs.map((h) => h.y1), ...vs.map((v) => v.y1));
    if (posicoes(hs.map((h) => h.y0), folga).length < 3) return [];
    const xs = posicoes(vs.map((v) => v.x0), folga).filter((x) => {
      const cobre = vs.filter((v) => Math.abs(v.x0 - x) <= folga).reduce((s, v) => s + v.y1 - v.y0, 0);
      return cobre >= (y1 - y0) * 0.9;
    });
    if (xs.length < 3 || xs.length > 16) return [];
    return xs.slice(1).map((x, i) => ({ x0: xs[i], x1: x, y0, y1 }));
  });
}

const ESCURO = 150;
/** Mais grosso que isto é barra, letra grande ou figura, e fica como está. */
const ESPESSURA_MAXIMA = 9;

export function retirarLinhas(
  pixels: Uint8ClampedArray, largura: number, altura: number, dpi: number,
): { horizontais: LinhaDaImagem[]; verticais: LinhaDaImagem[] } {
  // Cerca de 10 mm: nenhum traço de letra de texto comum chega a isso.
  const minimo = Math.round(dpi * 0.4);
  const escuro = (i: number) => (pixels[i * 4] + pixels[i * 4 + 1] + pixels[i * 4 + 2]) / 3 < ESCURO;
  const achadas = [true, false].map((deitada) => {
    const faixas = deitada ? altura : largura;
    const extensao = deitada ? largura : altura;
    const indice = (f: number, p: number) => (deitada ? f * largura + p : p * largura + f);
    interface Grupo { a: number; b: number; f0: number; f1: number; area: number; trechos: Array<[number, number, number]> }
    const prontos: Grupo[] = [];
    let ativos: Grupo[] = [];
    for (let f = 0; f < faixas; f += 1) {
      let inicio = -1;
      for (let p = 0; p <= extensao; p += 1) {
        const tinta = p < extensao && escuro(indice(f, p));
        if (tinta && inicio < 0) inicio = p;
        if (tinta || inicio < 0) continue;
        if (p - inicio >= minimo) {
          const [a, b] = [inicio, p - 1];
          // Digitalização torta: a linha desce em degraus que se tocam.
          const meus = ativos.filter((g) => g.trechos.some(([tf, ta, tb]) => f - tf <= 2 && ta <= b + 4 && tb >= a - 4));
          const g: Grupo = { a, b, f0: f, f1: f, area: b - a + 1, trechos: [[f, a, b]] };
          for (const m of meus) {
            g.a = Math.min(g.a, m.a); g.b = Math.max(g.b, m.b); g.f0 = Math.min(g.f0, m.f0);
            g.area += m.area; g.trechos.push(...m.trechos);
          }
          ativos = ativos.filter((x) => !meus.includes(x));
          ativos.push(g);
        }
        inicio = -1;
      }
      const vivos = ativos.filter((g) => f - g.f1 <= 2);
      prontos.push(...ativos.filter((g) => !vivos.includes(g)));
      ativos = vivos;
    }
    return [...prontos, ...ativos].filter((g) => g.area / (g.b - g.a + 1) <= ESPESSURA_MAXIMA).map((g) => ({ ...g, indice }));
  });

  // Só apaga depois de achar as duas direções: apagar antes cortaria a outra.
  achadas.forEach((grupos, k) => {
    const faixas = k === 0 ? altura : largura;
    for (const g of grupos) {
      for (const [f, a, b] of g.trechos) {
        for (let d = -2; d <= 2; d += 1) {
          if (f + d < 0 || f + d >= faixas) continue;
          for (let p = a; p <= b; p += 1) {
            const i = g.indice(f + d, p) * 4;
            pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
          }
        }
      }
    }
  });
  const [h, v] = achadas;
  return {
    horizontais: h.map((g) => ({ x0: g.a, x1: g.b, y0: (g.f0 + g.f1) / 2, y1: (g.f0 + g.f1) / 2 })),
    verticais: v.map((g) => ({ y0: g.a, y1: g.b, x0: (g.f0 + g.f1) / 2, x1: (g.f0 + g.f1) / 2 })),
  };
}
