/**
 * Vocabulário comum da conversão de PDF para Markdown.
 *
 * O caminho é: `extrair` lê o PDF e devolve trechos posicionados; `estruturar`
 * descobre títulos, parágrafos, listas e tabelas só pela geometria; `gerar`
 * escreve o Markdown. As duas últimas etapas não conhecem PDF nem navegador, e
 * por isso são testadas em Node.
 *
 * COORDENADAS: em pontos, com a origem no canto SUPERIOR esquerdo e o Y
 * crescendo para baixo, já com a rotação da página aplicada.
 */

/** Um pedaço de texto com posição e aparência uniformes. */
export interface Trecho {
  texto: string;
  x: number;
  /** Linha de base do texto. */
  y: number;
  largura: number;
  /** Tamanho da letra. */
  tamanho: number;
  negrito: boolean;
  italico: boolean;
  /** Endereço, quando o trecho é um link para a internet. */
  link?: string;
}

/** Linha reta desenhada na página: é o que denuncia uma tabela com bordas. */
export interface Regua {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PaginaExtraida {
  numero: number;
  largura: number;
  altura: number;
  trechos: Trecho[];
  horizontais: Regua[];
  verticais: Regua[];
  /** Texto na vertical (carimbo de margem, por exemplo), fora do fluxo. */
  deLado: string[];
  /** O texto veio de reconhecimento de imagem, e o tamanho da letra é estimado. */
  porOcr: boolean;
  /** Fração da página coberta por imagem, de 0 a 1. */
  imagem: number;
  /** Desenhos preenchidos: muitos, sem texto, são letras convertidas em curvas. */
  desenhos: number;
  /** A camada de texto não corresponde ao que se vê: copiar dali dá símbolos. */
  ilegivel: boolean;
}

/** Texto com estilo dentro de um parágrafo. */
export interface Corrida {
  texto: string;
  negrito: boolean;
  italico: boolean;
  link?: string;
}

export type Bloco =
  | { tipo: "titulo"; nivel: number; corridas: Corrida[]; pagina: number }
  | { tipo: "paragrafo"; corridas: Corrida[]; pagina: number }
  | { tipo: "item"; nivel: number; marcador: string; corridas: Corrida[]; pagina: number }
  | { tipo: "tabela"; linhas: Corrida[][][]; colunas: number[]; pagina: number };
