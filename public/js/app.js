import { store, api, defineRoutes, renderRoute, heading, mount, loading, stateBox, button, toast } from "./core.js";
import { renderMasuk, renderAdminLogin, verifyAdmin } from "./auth.js";
import { renderUjian, renderHasil } from "./student.js";
import {
  renderDashboard, renderExams, renderQuestions, renderUsers,
  renderSessions, renderResults, renderSettings,
} from "./admin.js";

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const toggle = document.getElementById("theme-toggle");
  toggle.setAttribute("aria-pressed", String(theme === "dark"));
  toggle.setAttribute("aria-label", theme === "dark" ? "Ganti ke tema terang" : "Ganti ke tema gelap");
}

applyTheme(store.theme);
document.getElementById("theme-toggle").addEventListener("click", () => {
  const next = store.theme === "dark" ? "light" : "dark";
  store.theme = next;
  applyTheme(next);
  toast(next === "dark" ? "Tema gelap aktif" : "Tema terang aktif", "ok");
});

window.addEventListener("hashchange", renderRoute);
window.addEventListener("resize", () => {
  if (window.matchMedia("(max-width: 900px)").matches) {
    document.getElementById("app-nav").hidden = true;
    const toggle = document.getElementById("nav-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  }
});

defineRoutes({
  masuk: renderMasuk,
  ujian: renderUjian,
  hasil: renderHasil,
  admin: async () => {
    if (await verifyAdmin()) await renderDashboard();
    else renderAdminLogin();
  },
  "admin/ujian": renderExams,
  "admin/materi": renderQuestions,
  "admin/peserta": renderUsers,
  "admin/sesi": renderSessions,
  "admin/hasil": renderResults,
  "admin/pengaturan": renderSettings,
});

api("settings").then((settings) => {
  if (settings.app_name) {
    document.getElementById("brand-name").textContent = settings.app_name;
  }
}).catch(() => {});
