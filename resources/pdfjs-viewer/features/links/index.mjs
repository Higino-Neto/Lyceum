// Links to the outside open in the browser. The viewer lives in a sandboxed
// frame that cannot open windows, so it hands the address to the app.
import { EVT_OPEN_LINK } from "../../lyceum-core.mjs";

export function installLinksFeature({ bus }) {
  const open = event => {
    if (event.type === "auxclick" && event.button !== 1) return;
    const link = event.target instanceof Element ? event.target.closest(".annotationLayer a[href]") : null;
    if (!link || !/^(https?|mailto):/i.test(link.href)) return;
    // Links inside the document also resolve to the address of the viewer.
    if (new URL(link.href).origin === window.location.origin) return;
    event.preventDefault();
    event.stopPropagation();
    bus.emit(EVT_OPEN_LINK, { url: link.href });
  };
  document.addEventListener("click", open, true);
  document.addEventListener("auxclick", open, true);
}
