# Créditos e licenças

Este site é uma obra derivada e é distribuído sob a **GNU AGPL-3.0** (ver `LICENSE`).

## Origem

As ferramentas de PDF vêm do módulo `ferramentas-pdf` do projeto
[SEI Pro](https://github.com/SEI-Pro/sei-pro), licenciado sob AGPL-3.0, no
commit `331c16c02e2b1654438ab06fc017f2cd8a99f9b4` (10/12/2026).

Este projeto não tem vínculo oficial com o SEI Pro. O nome e a
logo do SEI Pro não são usados na identidade do site.

## O que foi modificado (dezembro de 2026)

- De extensão de navegador para site estático.
- Retirada a integração com o SEI (trazer e enviar documentos do processo, ler
  o limite de tamanho do órgão), que só funciona dentro da extensão.
- Textos adaptados para uso geral.
- Corrigida a ferramenta Organizar, que removia e girava a página errada.
- Nova ferramenta PDF para Markdown.
- O OCR lê tabelas sem as bordas, coluna a coluna.
- Nome, logo e cores próprios; ícones trocados pela versão gratuita do Font Awesome.
- Política de segurança que só permite conexão com o próprio site.

O histórico do Git separa a importação original das modificações.

## Bibliotecas incluídas

| Componente | Licença |
|---|---|
| pdf.js (`pdfjs-dist`), da Mozilla | Apache-2.0 |
| `@cantoo/pdf-lib` | MIT |
| Tesseract.js e Tesseract | Apache-2.0 |
| Modelo de português do `tessdata_fast` | Apache-2.0 |
| `fflate` | MIT |
| `marked` | MIT |
| Font Awesome Free 5 | ícones CC BY 4.0, fontes SIL OFL 1.1, código MIT |
