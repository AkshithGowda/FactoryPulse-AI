import { mountMachine } from "/static/machine3d.js";

let viewer = null, current = null;
window.addEventListener("fp:detail", (e) => {
  const d = e.detail, el = document.getElementById("m3d");
  if (!el) return;
  if (current !== d.id) {
    if (viewer) viewer.dispose();
    viewer = mountMachine(el, d.id);
    current = d.id;
  }
  viewer.update({ status: d.status, fault: d.injected, op: d.status === "Critical" && d.injected ? "Breakdown" : "Running" });
});
