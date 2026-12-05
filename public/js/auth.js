import { api, adminApi, store, h, heading, nav, mount, field, button, toast, navigate, stateBox } from "./core.js";

export async function renderMasuk() {
  nav(false);
  heading("Masuk ujian", "Gunakan kode yang diberikan penguji, lalu isi identitas sesuai data peserta.");
  mount(h("div", { class: "state state-loading", role: "status", text: "Menyiapkan formulir" }));

  let settings;
  try {
    settings = await api("settings");
  } catch (error) {
    mount(stateBox("Pengaturan gagal dimuat", error.message,
      button("Coba lagi", { onclick: () => renderMasuk() })));
    return;
  }

  const kode = h("input", { type: "text", id: "join-code", autocomplete: "off", maxlength: "24", required: true, placeholder: "Misal: UJIAN123" });
  const nama = h("input", { type: "text", id: "join-name", autocomplete: "name", maxlength: "80", required: true, placeholder: "Nama lengkap" });
  const nomor = h("input", { type: "text", id: "join-id", autocomplete: "off", maxlength: "40", required: true, placeholder: "Nomor induk" });

  const submit = button("Lihat ujian", {
    type: "submit",
    variant: "primary",
    onclick: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        const data = await api("auth", {
          method: "POST",
          body: {
            action: "join",
            code: kode.value,
            name: nama.value,
            identifier: nomor.value,
          },
        });
        store.sessionToken = data.token;
        toast("Sesi ujian dibuat. Waktu mulai dihitung dari server.", "ok");
        navigate("ujian");
      } catch (error) {
        toast(error.message, "error");
        submit.disabled = false;
      }
    },
  });

  mount(
    h("div", { class: "login-card" },
      h("div", { class: "notice", text: settings.welcome_message || "Masukkan kode ujian dan identitas Anda untuk mulai." }),
      h("form", { class: "card", onsubmit: (event) => event.preventDefault() },
        field("Kode ujian", kode, "Kode dibuat oleh penguji dan dapat berbeda tiap ujian."),
        field("Nama lengkap", nama),
        field("Nomor induk", nomor),
        submit,
      ),
      h("p", { class: "small muted", style: "margin-top:16px" },
        "Penguji? ",
        h("a", { href: "#/admin", text: "Masuk ke pengelolaan", style: "color:var(--accent);font-weight:600" }),
      ),
      settings.support_contact
        ? h("p", { class: "small muted", text: `Bantuan: ${settings.support_contact}` })
        : null,
    ),
  );
}

export function renderAdminLogin() {
  nav(false);
  heading("Masuk penguji", "Kelola materi, jadwal, peserta, sesi, dan hasil ujian.");
  const password = h("input", { type: "password", id: "admin-password", autocomplete: "current-password", required: true });
  const submit = button("Masuk pengelolaan", {
    type: "submit",
    variant: "primary",
    onclick: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        const data = await api("auth", {
          method: "POST",
          body: { action: "admin_login", password: password.value },
        });
        store.adminToken = data.token;
        toast("Berhasil masuk", "ok");
        navigate("admin");
      } catch (error) {
        toast(error.message, "error");
        submit.disabled = false;
      }
    },
  });
  mount(
    h("div", { class: "login-card" },
      h("form", { class: "card", onsubmit: (event) => event.preventDefault() },
        field("Kata sandi penguji", password, "Kata sandi ditentukan lewat variabel lingkungan ADMIN_PASSWORD."),
        submit,
      ),
      h("p", { class: "small muted", style: "margin-top:16px" },
        "Peserta? ",
        h("a", { href: "#/masuk", text: "Kembali ke masuk ujian", style: "color:var(--accent);font-weight:600" }),
      ),
    ),
  );
}

export async function verifyAdmin() {
  if (!store.adminToken) return false;
  try {
    await adminApi("settings");
    return true;
  } catch {
    store.clearAdmin();
    return false;
  }
}
