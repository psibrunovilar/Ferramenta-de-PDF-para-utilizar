/**
 * Encontra e oculta dados pessoais no Markdown, com os detectores do Tarjar.
 *
 * O dado é trocado por um rótulo inteiro ("[CPF omitido]"), e não por asteriscos
 * parciais: meio CPF ainda ajuda a identificar alguém, e asterisco é marcação.
 */

import {
  detectarNoTexto, TIPOS, TIPOS_ORDENADOS, type DeteccaoTexto, type TipoDado,
} from "../tarjar/deteccao";

export type GrupoDeDados = { tipo: TipoDado; rotulo: string; quantidade: number; padrao: boolean };

export const TIPOS_DE_DADO = TIPOS_ORDENADOS.filter((t) => t !== "termo");

export function encontrarDados(markdown: string, termos: string[] = []): DeteccaoTexto[] {
  return detectarNoTexto(markdown, { tipos: TIPOS_DE_DADO, termosLivres: termos });
}

export function agruparDados(achados: DeteccaoTexto[]): GrupoDeDados[] {
  return TIPOS_DE_DADO.map((tipo) => {
    const quantidade = achados.filter((a) => a.tipo === tipo).length;
    return { tipo, rotulo: quantidade === 1 ? TIPOS[tipo].rotulo : TIPOS[tipo].rotuloPlural, quantidade, padrao: TIPOS[tipo].padrao };
  }).filter((g) => g.quantidade > 0);
}

export function ocultarDados(markdown: string, tipos: TipoDado[], termos: string[] = []) {
  const alvo = new Set<TipoDado>([...tipos, "termo"]);
  // Detecta com TODOS os tipos ligados e só depois filtra: assim o resultado é o
  // mesmo que a tela contou, e um CNPJ desmarcado não reaparece como telefone.
  const achados = encontrarDados(markdown, termos).filter((a) => alvo.has(a.tipo));
  let texto = markdown;
  for (const a of [...achados].reverse()) {
    const rotulo = a.tipo === "termo" ? "[dado omitido]" : `[${TIPOS[a.tipo].rotulo} omitido]`;
    texto = texto.slice(0, a.inicio) + rotulo + texto.slice(a.fim);
  }
  return { texto, quantidade: achados.length };
}
