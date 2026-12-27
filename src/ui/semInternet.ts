/** Prepara o uso sem internet e avisa quando há versão nova do site. */

import { recursoDoSite } from "@/plataforma/recursos";
import { el, repor } from "@/ui/dom";

export function criarSemInternet() {
  const situacao = el("p", { class: "fpdf-rodape__situacao", role: "status" });
  const aviso = el("div", { class: "fpdf-largura fpdf-versao", role: "status", hidden: true });

  function oferecer(nova: ServiceWorker) {
    repor(
      aviso,
      "Há uma versão nova do site. Salve o que estiver fazendo antes de atualizar.",
      el("button", {
        type: "button",
        class: "fpdf-botao fpdf-botao--secundario",
        onclick: () => {
          navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
          nova.postMessage("atualizar");
        },
      }, "Atualizar"),
    );
    aviso.hidden = false;
  }

  async function iniciar() {
    // Ausente em navegador antigo e em janela anônima de alguns: o site segue normal.
    if (!("serviceWorker" in navigator)) return;
    try {
      const registro = await navigator.serviceWorker.register(recursoDoSite("sw.js"), { updateViaCache: "none" });
      const pronto = () => repor(situacao, "Pronto para uso sem internet neste navegador.");
      const acompanhar = (w: ServiceWorker | null) => {
        if (!w) return;
        const primeira = !registro.active;
        if (primeira) repor(situacao, "Preparando o uso sem internet...");
        const conferir = () => {
          if (w.state === "installed" && !primeira) oferecer(w);
          if (w.state === "activated") pronto();
          if (w.state === "redundant" && primeira) repor(situacao, "Não foi possível preparar o uso sem internet. Nova tentativa na próxima visita.");
        };
        w.addEventListener("statechange", conferir);
        conferir();
      };
      if (registro.active) pronto();
      if (registro.waiting && registro.active) oferecer(registro.waiting);
      acompanhar(registro.installing);
      registro.addEventListener("updatefound", () => acompanhar(registro.installing));
    } catch {
      repor(situacao, "Este navegador não permitiu preparar o uso sem internet.");
    }
  }

  return { situacao, aviso, iniciar };
}
