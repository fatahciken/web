// Inti aplikasi: akses API, router, dan pembangun DOM.
// Semua teks dari server dipasang lewat textContent, bukan innerHTML.

const read = (key, fallback = "") => {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
};

const write = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* mode privat: tetap jalan tanpa penyimpanan */
  }
};

export const store = {
  get adminToken() { return read("ru.admin"); },
  set adminToken(value) { write("ru.admin", value); },
  get sessionToken() { return read("ru.session"); },
  set sessionToken(value) { write("ru.session", value); },
  get theme() { return read("ru.theme", "light"); },
  set theme(value) { write("ru.theme", value); },
  clearAdmin() { write("ru.admin", ""); },
  clearSession() { write("ru.session", ""); },
};

export async function api(path, options = {}) {
  const { method = "GET", body, token, raw = false } = options;
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Tidak dapat menghubungi server. Periksa koneksi Anda.");
  }

  if (raw) {
    if (!response.ok) throw new Error("Gagal mengunduh berkas");
    return response;
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Respons server tidak dapat dibaca");
  }
  if (!payload.ok) {
    const error = new Error(payload.message || payload.error || "Permintaan gagal");
    error.code = payload.error;
    throw error;
  }
  return payload.data;
}

export function adminApi(path, options = {}) {
  return api(path, { ...options, token: store.adminToken });
}

// h("div", { class:"card", onclick:fn }, "teks", [anak lain])
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = String(value);
    else if (key === "value") node.value = value;
    else if (key === "checked" || key === "disabled" || key === "hidden" || key === "required") {
      node[key] = Boolean(value);
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key.startsWith("data-") || key.startsWith("aria-")) {
      node.setAttribute(key, String(value));
    } else {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function mount(...children) {
  const view = document.getElementById("view");
  clear(view);
  append(view, children);
}

export function heading(title, subtitle = "") {
  document.getElementById("page-title").textContent = title;
  document.getElementById("page-subtitle").textContent = subtitle;
  document.title = `${title} - Ruang Ujian`;
}

export function nav(visible, active = "") {
  const element = document.getElementById("app-nav");
  const narrow = window.matchMedia("(max-width: 900px)").matches;
  element.hidden = !visible || narrow;
  document.getElementById("header-context").textContent = visible ? "Mode admin" : "Mode peserta";
  const toggle = document.getElementById("nav-toggle");
  if (!visible && toggle) toggle.remove();
  if (visible && !toggle) {
    const button = h("button", {
      type: "button",
      class: "icon-button",
      id: "nav-toggle",
      "aria-label": "Buka atau tutup menu pengelolaan",
      "aria-expanded": String(!element.hidden),
      onclick: () => {
        const panel = document.getElementById("app-nav");
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", String(!panel.hidden));
      },
    }, h("span", { "aria-hidden": "true", text: "☰" }), h("span", { class: "nav-label", text: "Menu" }));
    const header = document.querySelector(".header-actions");
    header.insertBefore(button, header.firstChild);
  }
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (link.dataset.nav === active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

export function stateBox(title, message, action = null) {
  const content = [h("strong", { text: title }), h("span", { text: message })];
  if (action) content.push(h("div", { class: "row", style: "margin-top:16px" }, action));
  return h("div", { class: "state" }, content);
}

export function loading(label = "Memuat data") {
  return h("div", { class: "state state-loading", role: "status", text: label });
}

export function toast(message, kind = "info") {
  const area = document.getElementById("toast-area");
  const node = h("div", { class: "toast", role: "status", "data-kind": kind, text: message });
  area.append(node);
  window.setTimeout(() => node.remove(), 4200);
}

export function modal({ title, content = [], actions = [], onClose = null }) {
  const root = document.getElementById("modal-root");
  const previous = document.activeElement;
  const dialog = h("div", {
    class: "modal",
    role: "dialog",
    "aria-modal": "true",
    "aria-label": title,
  });
  append(dialog, [h("h2", { text: title }), ...content]);

  function close() {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
    if (previous instanceof HTMLElement) previous.focus();
    if (onClose) onClose();
  }
  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
    if (event.key === "Tab") {
      const focusable = [...dialog.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter((el) => !el.disabled);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  const actionRow = h("div", { class: "modal-actions" }, actions.map((action) => {
    if (action.close === false) return action;
    return wrapClose(action, close);
  }));
  dialog.append(actionRow);

  const backdrop = h("div", {
    class: "modal-backdrop",
    onmousedown: (event) => { if (event.target === backdrop) close(); },
  }, dialog);
  root.append(backdrop);
  document.addEventListener("keydown", onKey);
  const first = dialog.querySelector("button, input, select, textarea");
  if (first) first.focus();
  return close;
}

function wrapClose(node, close) {
  node.addEventListener("click", close);
  return node;
}

export function confirmAction({ title, message, confirmText = "Lanjutkan", onConfirm }) {
  const close = modal({
    title,
    content: [h("p", { class: "small muted", text: message })],
    actions: [
      h("button", { type: "button", class: "button", text: "Batal" }),
      (() => {
        const node = h("button", {
          type: "button",
          class: "button button-danger",
          text: confirmText,
          onclick: async () => {
            node.disabled = true;
            try {
              await onConfirm();
              close();
            } catch (error) {
              node.disabled = false;
              toast(error.message, "error");
            }
          },
        });
        node.close = false;
        return node;
      })(),
    ],
  });
}

let fieldCounter = 0;
export function field(labelText, control, hint = "") {
  if (!control.id) control.id = `field-${++fieldCounter}`;
  const hintNode = hint ? h("p", { class: "field-hint", id: `${control.id}-hint`, text: hint }) : null;
  if (hintNode) control.setAttribute("aria-describedby", hintNode.id);
  return h("div", { class: "field" },
    h("label", { for: control.id, text: labelText }),
    control,
    hintNode);
}

export function button(label, options = {}) {
  return h("button", {
    type: options.type || "button",
    class: `button ${options.variant ? `button-${options.variant}` : ""}`.trim(),
    text: label,
    disabled: Boolean(options.disabled),
    onclick: options.onclick,
    id: options.id,
  });
}

export function formatDateTime(ms) {
  if (!ms) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(ms));
}

export function formatInputDate(ms) {
  const date = new Date(ms || Date.now() + 3600000);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function fromInputDate(value) {
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const jam = Math.floor(total / 3600);
  const menit = Math.floor((total % 3600) / 60);
  const detik = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return jam > 0 ? `${jam}:${pad(menit)}:${pad(detik)}` : `${pad(menit)}:${pad(detik)}`;
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = h("a", { href: url, download: filename });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
  downloadBlob(filename, new Blob([text], { type: mime }));
}

export function navigate(path) {
  if (location.hash === `#/${path}`) renderRoute();
  else location.hash = `#/${path}`;
}

let routes = {};
export function defineRoutes(map) {
  routes = { ...routes, ...map };
  renderRoute();
}

export async function renderRoute() {
  const raw = location.hash.replace(/^#\/?/, "");
  const route = raw || "masuk";
  const handler = routes[route] || routes.masuk;
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (link.dataset.nav === route) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  try {
    await handler();
  } catch (error) {
    heading("Terjadi kesalahan");
    mount(stateBox("Halaman gagal dimuat", error.message,
      button("Kembali ke masuk", { onclick: () => navigate("masuk") })));
  }
}
