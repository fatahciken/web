import {
  adminApi, store, h, heading, nav, mount, field, button, toast, modal, confirmAction,
  loading, stateBox, formatDateTime, formatInputDate, fromInputDate, formatDuration,
  downloadBlob,
} from "./core.js";

let pollTimer = null;
let selectedExam = "";

function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer);
  pollTimer = null;
}

function guard() {
  if (!store.adminToken) {
    location.hash = "#/admin";
    return false;
  }
  return true;
}

async function page(route, title, subtitle, loaders, render) {
  stopPolling();
  if (!guard()) return;
  nav(true, route);
  heading(title, subtitle);
  mount(loading());
  try {
    const values = await Promise.all(loaders.map((loader) => loader()));
    mount(...render(...values));
  } catch (error) {
    mount(stateBox("Data gagal dimuat", error.message,
      button("Coba lagi", { onclick: () => page(route, title, subtitle, loaders, render) })));
  }
}

const listExams = () => adminApi("exams");
const listUsers = () => adminApi("users");
const listQuestions = (id) => adminApi(`questions?exam_id=${encodeURIComponent(id)}`);
const listSessions = (id) => adminApi(`sessions${id ? `?exam_id=${encodeURIComponent(id)}` : ""}`);
const listResults = (id) => adminApi(`results${id ? `?exam_id=${encodeURIComponent(id)}` : ""}`);

function examSelect(exams, value, onchange, includeAll = false) {
  const select = h("select", { id: "exam-filter", onchange: () => onchange(select.value) });
  if (includeAll) select.append(h("option", { value: "", text: "Semua ujian" }));
  for (const exam of exams) select.append(h("option", { value: exam.id, text: exam.name, selected: exam.id === value }));
  return select;
}

function empty(label, message, action = null) {
  return stateBox(label, message, action);
}

function table(headers, rows, fallback = "Belum ada data.") {
  if (!rows.length) return empty("Belum ada data", fallback);
  return h("div", { class: "table-wrap" },
    h("table", {},
      h("thead", {}, h("tr", {}, headers.map((name) => h("th", { text: name })))),
      h("tbody", {}, rows.map((cells) => h("tr", {}, cells.map((cell) => h("td", {}, cell))))),
    ),
  );
}

function mobileRows(rows) {
  if (!rows.length) return null;
  return h("div", { class: "mobile-table-card stack" }, rows);
}

// --------------------------------------------------------------- ringkasan

export async function renderDashboard() {
  await page("admin", "Ringkasan", "Angka di bawah berasal dari data yang tersimpan, bukan perkiraan.",
    [listExams, listQuestionsAll, listUsers, listSessions, listResults],
    (exams, questions, users, sessions, results) => {
      const active = sessions.filter((s) => !s.submit_at && s.status === "active").length;
      const published = exams.filter((e) => e.status === "published").length;
      const cards = [
        ["Ujian", exams.length, `${published} sudah dibuka`],
        ["Soal", questions.length, "di seluruh ujian"],
        ["Peserta", users.length, "terdaftar"],
        ["Sesi aktif", active, `${sessions.length} sesi dibuat`],
        ["Hasil masuk", results.length, "sudah dikumpulkan"],
      ].map(([label, value, note]) => h("article", { class: "card" },
        h("p", { class: "card-title", text: label }),
        h("p", { class: "card-value tabular", text: String(value) }),
        h("p", { class: "small muted", text: note }),
      ));
      return [
        h("div", { class: "grid-cards" }, cards),
        h("section", { class: "card", style: "margin-top:24px" },
          h("h2", { text: "Ujian terbaru" }),
          table(["Nama", "Kode", "Status", "Jendela"],
            exams.slice(-5).reverse().map((exam) => [
              h("strong", { text: exam.name }),
              h("span", { class: "tabular", text: exam.code }),
              h("span", { class: `chip ${exam.status === "published" ? "chip-ok" : ""}`, text: exam.status === "published" ? "Dibuka" : "Draft" }),
              h("span", { class: "small muted", text: `${formatDateTime(exam.start_at)} sampai ${formatDateTime(exam.end_at)}` }),
            ]), "Belum ada ujian. Buat ujian pertama Anda."),
        ),
        h("div", { class: "row", style: "margin-top:16px" },
          button("Buat ujian baru", { variant: "primary", onclick: () => examModal(null, exams, async () => renderDashboard()) }),
          button("Kelola materi", { onclick: () => { location.hash = "#/admin/materi"; } }),
        ),
      ];
    },
  );
}

function listQuestionsAll() {
  return adminApi("exams").then(async (exams) => {
    const groups = await Promise.all(exams.map((exam) => listQuestions(exam.id).catch(() => [])));
    return groups.flat();
  });
}

// ------------------------------------------------------------------ ujian

export async function renderExams() {
  await page("admin/ujian", "Ujian", "Buat jadwal, atur durasi, dan buka kode akses untuk peserta.",
    [listExams], (exams) => {
      const rows = exams.map((exam) => [
        h("div", {}, h("strong", { text: exam.name }), h("div", { class: "small muted", text: exam.description || "-" })),
        h("span", { class: "tabular", text: exam.code }),
        h("span", { class: "small", text: `${formatDateTime(exam.start_at)}\nsampai ${formatDateTime(exam.end_at)}` }),
        h("span", { class: "small tabular", text: `${exam.duration_min} menit` }),
        h("span", { class: `chip ${exam.status === "published" ? "chip-ok" : ""}`, text: exam.status === "published" ? "Dibuka" : "Draft" }),
        h("div", { class: "row" },
          button("Ubah", { onclick: () => examModal(exam, exams, async () => renderExams()) }),
          button(exam.status === "published" ? "Tutup" : "Buka", {
            onclick: () => confirmAction({
              title: exam.status === "published" ? "Tutup ujian" : "Buka ujian",
              message: exam.status === "published"
                ? "Peserta tidak bisa masuk setelah ujian ditutup."
                : "Kode ujian dapat dipakai peserta sesuai jendela waktu.",
              confirmText: exam.status === "published" ? "Tutup" : "Buka",
              onConfirm: async () => {
                await adminApi("exams", { method: "POST", body: { action: "publish", id: exam.id, publish: exam.status !== "published" } });
                toast("Status ujian diperbarui", "ok");
                renderExams();
              },
            }),
          }),
          button("Hapus", { variant: "danger", onclick: () => confirmAction({
            title: "Hapus ujian",
            message: `Soal milik ${exam.name} ikut terhapus. Sesi yang sudah berjalan tetap tersimpan.`,
            confirmText: "Hapus ujian",
            onConfirm: async () => {
              await adminApi(`exams?id=${encodeURIComponent(exam.id)}`, { method: "DELETE" });
              toast("Ujian dihapus", "ok");
              renderExams();
            },
          }) }),
        ),
      ]);
      return [
        h("div", { class: "toolbar" },
          button("Buat ujian", { variant: "primary", onclick: () => examModal(null, exams, async () => renderExams()) }),
        ),
        table(["Ujian", "Kode", "Jendela", "Durasi", "Status", "Aksi"], rows, "Belum ada ujian. Klik Buat ujian untuk mulai."),
        mobileRows(exams.map((exam) => h("article", { class: "card" },
          h("h3", { text: exam.name }),
          h("p", { class: "small muted", text: `Kode ${exam.code} - ${exam.duration_min} menit` }),
          h("p", { class: "small", text: `${formatDateTime(exam.start_at)} sampai ${formatDateTime(exam.end_at)}` }),
          h("div", { class: "row" },
            button("Ubah", { onclick: () => examModal(exam, exams, async () => renderExams()) }),
            button(exam.status === "published" ? "Tutup" : "Buka", {
              onclick: async () => {
                await adminApi("exams", { method: "POST", body: { action: "publish", id: exam.id, publish: exam.status !== "published" } });
                renderExams();
              },
            }),
          ),
        ))),
      ];
    },
  );
}

function examModal(exam, exams, onSave) {
  const isEdit = Boolean(exam);
  const name = h("input", { type: "text", maxlength: "120", value: exam?.name || "" });
  const code = h("input", { type: "text", maxlength: "24", value: exam?.code || "" });
  const description = h("textarea", { text: exam?.description || "" });
  const starts = h("input", { type: "datetime-local", value: formatInputDate(exam?.start_at) });
  const ends = h("input", { type: "datetime-local", value: formatInputDate(exam?.end_at || Date.now() + 7200000) });
  const duration = h("input", { type: "number", min: "1", max: "600", value: String(exam?.duration_min || 60) });
  const count = h("input", { type: "number", min: "0", max: "500", value: String(exam?.question_count || 0) });
  const pass = h("input", { type: "number", min: "0", max: "100", value: String(exam?.pass_score || 70) });
  const randomQuestions = h("input", { type: "checkbox", checked: exam?.random_questions ?? true });
  const randomOptions = h("input", { type: "checkbox", checked: exam?.random_options ?? true });
  const resultMode = h("select", {});
  [["skor", "Hanya skor"], ["langsung", "Skor dan pembahasan"], ["tertutup", "Menunggu publikasi penguji"]]
    .forEach(([value, label]) => resultMode.append(h("option", { value, text: label, selected: (exam?.result_mode || "skor") === value })));
  const published = h("input", { type: "checkbox", checked: exam?.results_published ?? false });

  const close = modal({
    title: isEdit ? "Ubah ujian" : "Buat ujian",
    content: [
      field("Nama ujian", name),
      field("Kode akses", code, "4 sampai 24 karakter. Peserta memakai kode ini untuk masuk."),
      field("Deskripsi", description),
      h("div", { class: "split" }, field("Mulai", starts), field("Selesai", ends)),
      h("div", { class: "split" },
        field("Durasi (menit)", duration),
        field("Jumlah soal diambil (0 = semua)", count),
      ),
      field("Batas lulus (%)", pass),
      field("Mode hasil", resultMode),
      h("div", { class: "row", style: "margin-bottom:16px" },
        h("label", { style: "display:flex;align-items:center;gap:8px" }, randomQuestions, h("span", { text: "Acak urutan soal" })),
        h("label", { style: "display:flex;align-items:center;gap:8px" }, randomOptions, h("span", { text: "Acak pilihan jawaban" })),
        h("label", { style: "display:flex;align-items:center;gap:8px" }, published, h("span", { text: "Hasil dipublikasikan" })),
      ),
    ],
    actions: [
      button("Batal"),
      (() => {
        const save = button(isEdit ? "Simpan perubahan" : "Buat ujian", { variant: "primary" });
        save.close = false;
        save.addEventListener("click", async () => {
          save.disabled = true;
          const body = {
            name: name.value.trim(),
            code: code.value.trim().toUpperCase(),
            description: description.value.trim(),
            start_at: fromInputDate(starts.value),
            end_at: fromInputDate(ends.value),
            duration_min: Number(duration.value),
            question_count: Number(count.value),
            pass_score: Number(pass.value),
            random_questions: randomQuestions.checked,
            random_options: randomOptions.checked,
            result_mode: resultMode.value,
            results_published: published.checked,
          };
          if (isEdit) body.id = exam.id;
          try {
            await adminApi("exams", { method: isEdit ? "PUT" : "POST", body });
            toast(isEdit ? "Ujian diperbarui" : "Ujian dibuat", "ok");
            close();
            onSave();
          } catch (error) {
            toast(error.message, "error");
            save.disabled = false;
          }
        });
        return save;
      })(),
    ],
  });
}

// ------------------------------------------------------------------ materi

export async function renderQuestions() {
  stopPolling();
  if (!guard()) return;
  nav(true, "admin/materi");
  heading("Materi soal", "Kunci jawaban disimpan di server dan tidak dikirim ke peserta.");
  mount(loading());
  try {
    const exams = await listExams();
    if (!exams.length) {
      mount(empty("Belum ada ujian", "Buat ujian dulu sebelum menambahkan soal.",
        button("Buat ujian", { onclick: () => { location.hash = "#/admin/ujian"; } })));
      return;
    }
    if (!selectedExam || !exams.some((e) => e.id === selectedExam)) selectedExam = exams[0].id;
    const questions = await listQuestions(selectedExam);
    drawQuestions(exams, questions);
  } catch (error) {
    mount(stateBox("Materi gagal dimuat", error.message,
      button("Coba lagi", { onclick: () => renderQuestions() })));
  }
}

function drawQuestions(exams, questions) {
  const exam = exams.find((e) => e.id === selectedExam);
  const refresh = () => renderQuestions();
  const rows = questions.map((question, index) => [
    h("span", { class: "tabular", text: String(index + 1) }),
    h("div", {}, h("strong", { text: question.text }),
      question.explanation ? h("div", { class: "small muted", text: question.explanation }) : null),
    h("span", { class: "chip", text: typeLabel(question.type) }),
    h("span", { class: "small", text: question.options.map((o) => o.text).join(" / ") || "Esai" }),
    h("span", { class: "small", text: Array.isArray(question.answer) ? question.answer.join(", ") : (question.answer || "-") }),
    h("span", { class: "tabular", text: String(question.points) }),
    h("div", { class: "row" },
      button("Ubah", { onclick: () => questionModal(question, selectedExam, refresh) }),
      button("Hapus", { variant: "danger", onclick: () => confirmAction({
        title: "Hapus soal", message: "Soal yang dihapus tidak bisa dikembalikan.",
        confirmText: "Hapus soal",
        onConfirm: async () => {
          await adminApi(`questions?id=${encodeURIComponent(question.id)}`, { method: "DELETE" });
          toast("Soal dihapus", "ok");
          refresh();
        },
      }) }),
    ),
  ]);
  mount(
    h("div", { class: "toolbar" },
      h("div", { class: "field" }, h("label", { for: "exam-filter", text: "Ujian" }),
        examSelect(exams, selectedExam, (value) => { selectedExam = value; renderQuestions(); })),
      button("Tambah soal", { variant: "primary", onclick: () => questionModal(null, selectedExam, refresh) }),
      button("Impor banyak", { onclick: () => bulkQuestions(selectedExam, refresh) }),
    ),
    h("p", { class: "small muted", text: `${questions.length} soal pada ${exam?.name || "ujian ini"}.` }),
    table(["No", "Soal", "Jenis", "Pilihan", "Kunci", "Poin", "Aksi"], rows, "Belum ada soal pada ujian ini."),
    mobileRows(questions.map((question, index) => h("article", { class: "card" },
      h("h3", { text: `${index + 1}. ${question.text}` }),
      h("p", { class: "small muted", text: `${typeLabel(question.type)} - ${question.points} poin` }),
      h("div", { class: "row" },
        button("Ubah", { onclick: () => questionModal(question, selectedExam, refresh) }),
        button("Hapus", { variant: "danger", onclick: () => confirmAction({
          title: "Hapus soal", message: "Soal yang dihapus tidak bisa dikembalikan.",
          confirmText: "Hapus soal",
          onConfirm: async () => {
            await adminApi(`questions?id=${encodeURIComponent(question.id)}`, { method: "DELETE" });
            refresh();
          },
        }) }),
      ),
    ))),
  );
}

function typeLabel(type) {
  return ({ single: "Pilihan tunggal", multiple: "Pilihan ganda", true_false: "Benar salah", esai: "Esai" })[type] || type;
}

function questionModal(question, examId, onSave) {
  const isEdit = Boolean(question);
  const text = h("textarea", { text: question?.text || "" });
  const type = h("select", {});
  [["single", "Pilihan tunggal"], ["multiple", "Pilihan ganda"], ["true_false", "Benar salah"], ["esai", "Esai"]]
    .forEach(([value, label]) => type.append(h("option", { value, text: label, selected: (question?.type || "single") === value })));
  const options = h("textarea", {
    id: "question-options",
    placeholder: "Satu pilihan per baris",
    text: (question?.options || []).map((o) => o.text).join("\n"),
  });
  const answer = h("input", { type: "text", value: Array.isArray(question?.answer) ? question.answer.join(", ") : (question?.answer || ""), placeholder: "Teks jawaban yang benar" });
  const explanation = h("textarea", { text: question?.explanation || "" });
  const category = h("input", { type: "text", value: question?.category || "" });
  const points = h("input", { type: "number", min: "1", max: "100", value: String(question?.points || 1) });

  const close = modal({
    title: isEdit ? "Ubah soal" : "Tambah soal",
    content: [
      field("Teks soal", text),
      field("Jenis soal", type),
      field("Pilihan jawaban", options, "Satu pilihan per baris. Kunci harus sama persis dengan teks pilihan."),
      field("Kunci jawaban", answer, "Untuk pilihan ganda, pisahkan beberapa kunci dengan koma."),
      field("Pembahasan", explanation),
      h("div", { class: "split" }, field("Kategori", category), field("Poin", points)),
    ],
    actions: [
      button("Batal"),
      (() => {
        const save = button(isEdit ? "Simpan soal" : "Tambah soal", { variant: "primary" });
        save.close = false;
        save.addEventListener("click", async () => {
          save.disabled = true;
          const list = options.value.split("\n").map((s) => s.trim()).filter(Boolean);
          const answerList = answer.value.split(",").map((s) => s.trim()).filter(Boolean);
          const body = {
            exam_id: examId,
            text: text.value.trim(),
            type: type.value,
            options: list,
            answer: type.value === "multiple" ? answerList : (answerList[0] || ""),
            explanation: explanation.value.trim(),
            category: category.value.trim(),
            points: Number(points.value),
          };
          if (isEdit) body.id = question.id;
          try {
            await adminApi("questions", { method: isEdit ? "PUT" : "POST", body });
            toast("Soal disimpan", "ok");
            close();
            onSave();
          } catch (error) {
            toast(error.message, "error");
            save.disabled = false;
          }
        });
        return save;
      })(),
    ],
  });
}

function bulkQuestions(examId, onSave) {
  const input = h("textarea", {
    style: "min-height:260px;font-family:var(--font-number);font-size:12px",
    placeholder: ' [{"text":"Soal?","type":"single","options":["Ya","Tidak"],"answer":"Ya","points":1}] ',
  });
  const close = modal({
    title: "Impor banyak soal",
    content: [
      h("p", { class: "small muted", text: "Tempelkan larik JSON. Field opsional: type, options, answer, explanation, category, points. Maksimal 200 soal." }),
      field("Data JSON", input),
    ],
    actions: [
      button("Batal"),
      (() => {
        const save = button("Impor sekarang", { variant: "primary" });
        save.close = false;
        save.addEventListener("click", async () => {
          save.disabled = true;
          try {
            const items = JSON.parse(input.value);
            if (!Array.isArray(items)) throw new Error("Data harus berupa larik JSON");
            const result = await adminApi("questions", { method: "POST", body: { action: "bulk", exam_id: examId, items } });
            toast(`${result.inserted} soal masuk, ${result.skipped} dilewati`, "ok");
            close();
            onSave();
          } catch (error) {
            toast(error.message, "error");
            save.disabled = false;
          }
        });
        return save;
      })(),
    ],
  });
}

// ----------------------------------------------------------------- peserta

export async function renderUsers() {
  await page("admin/peserta", "Peserta", "Daftar peserta yang boleh mengikuti ujian.",
    [listUsers], (users) => {
      const rows = users.map((user) => [
        h("strong", { text: user.name }),
        h("span", { class: "tabular", text: user.identifier }),
        h("span", { class: "small", text: user.email || "-" }),
        h("span", { class: "small muted", text: formatDateTime(user.created_at) }),
        button("Hapus", { variant: "danger", onclick: () => confirmAction({
          title: "Hapus peserta", message: `${user.name} tidak akan bisa masuk memakai nomor induk ini.`,
          confirmText: "Hapus peserta",
          onConfirm: async () => {
            await adminApi(`users?id=${encodeURIComponent(user.id)}`, { method: "DELETE" });
            toast("Peserta dihapus", "ok");
            renderUsers();
          },
        }) }),
      ]);
      return [
        h("div", { class: "toolbar" },
          button("Tambah peserta", { variant: "primary", onclick: () => userModal(null, () => renderUsers()) }),
          button("Impor banyak", { onclick: () => bulkUsers(() => renderUsers()) }),
        ),
        table(["Nama", "Nomor induk", "Email", "Ditambahkan", "Aksi"], rows, "Belum ada peserta terdaftar."),
      ];
    },
  );
}

function userModal(user, onSave) {
  const name = h("input", { type: "text", value: user?.name || "" });
  const identifier = h("input", { type: "text", value: user?.identifier || "" });
  const email = h("input", { type: "email", value: user?.email || "" });
  const close = modal({
    title: user ? "Ubah peserta" : "Tambah peserta",
    content: [field("Nama", name), field("Nomor induk", identifier), field("Email", email)],
    actions: [
      button("Batal"),
      (() => {
        const save = button("Simpan", { variant: "primary" });
        save.close = false;
        save.addEventListener("click", async () => {
          save.disabled = true;
          try {
            await adminApi("users", { method: "POST", body: { name: name.value, identifier: identifier.value, email: email.value } });
            toast("Peserta disimpan", "ok");
            close();
            onSave();
          } catch (error) {
            toast(error.message, "error");
            save.disabled = false;
          }
        });
        return save;
      })(),
    ],
  });
}

function bulkUsers(onSave) {
  const input = h("textarea", { style: "min-height:220px;font-family:var(--font-number);font-size:12px", placeholder: '[{"name":"Nama","identifier":"12345","email":""}]' });
  const close = modal({
    title: "Impor banyak peserta",
    content: [field("Data JSON", input, "Larik JSON berisi name, identifier, dan email.")],
    actions: [
      button("Batal"),
      (() => {
        const save = button("Impor sekarang", { variant: "primary" });
        save.close = false;
        save.addEventListener("click", async () => {
          save.disabled = true;
          try {
            const items = JSON.parse(input.value);
            if (!Array.isArray(items)) throw new Error("Data harus berupa larik JSON");
            const result = await adminApi("users", { method: "POST", body: { action: "bulk", items } });
            toast(`${result.inserted} peserta masuk, ${result.skipped} dilewati`, "ok");
            close();
            onSave();
          } catch (error) {
            toast(error.message, "error");
            save.disabled = false;
          }
        });
        return save;
      })(),
    ],
  });
}

// -------------------------------------------------------------------- sesi

export async function renderSessions() {
  stopPolling();
  if (!guard()) return;
  nav(true, "admin/sesi");
  heading("Sesi ujian", "Pantau pengerjaan berlangsung. Data diperbarui setiap lima detik.", true);
  mount(loading());
  try {
    const exams = await listExams();
    const draw = async () => {
      try {
        const sessions = await listSessions(selectedExam);
        const rows = sessions.map((session) => {
          const elapsed = Math.max(0, Math.floor(((session.last_seen || session.start_at) - session.start_at) / 1000));
          return [
            h("strong", { text: session.name }),
            h("span", { class: "small", text: session.identifier }),
            h("span", { class: "small", text: session.exam_name }),
            h("span", { class: `chip ${session.status === "active" ? "chip-ok" : "chip-warn"}`, text: statusLabel(session.status) }),
            h("span", { class: "tabular small", text: formatDuration(elapsed) }),
            h("span", { class: "tabular", text: String(session.events?.length || 0) }),
            h("span", { class: "small muted", text: formatDateTime(session.last_seen) }),
          ];
        });
        const toolbar = h("div", { class: "toolbar" },
          h("div", { class: "field" }, h("label", { for: "exam-filter", text: "Ujian" }),
            examSelect(exams, selectedExam, (value) => { selectedExam = value; draw(); }, true)),
          h("span", { class: "small muted", text: `${sessions.length} sesi ditampilkan` }),
        );
        mount(toolbar, table(["Peserta", "Nomor induk", "Ujian", "Status", "Aktivitas", "Pelanggaran", "Terakhir"], rows, "Belum ada sesi untuk ujian ini."));
      } catch (error) {
        mount(stateBox("Sesi gagal dimuat", error.message,
          button("Coba lagi", { onclick: () => renderSessions() })));
      }
    };
    await draw();
    pollTimer = window.setInterval(draw, 5000);
  } catch (error) {
    mount(stateBox("Sesi gagal dimuat", error.message,
      button("Coba lagi", { onclick: () => renderSessions() })));
  }
}

function statusLabel(status) {
  return ({ active: "Berjalan", done: "Selesai", timeout: "Waktu habis", flagged: "Terflagasi", abandoned: "Ditinggalkan" })[status] || status;
}

// -------------------------------------------------------------------- hasil

export async function renderResults() {
  stopPolling();
  if (!guard()) return;
  nav(true, "admin/hasil");
  heading("Hasil ujian", "Nilai akhir dihitung server. Esai dapat dinilai dari halaman ini.");
  mount(loading());
  try {
    const exams = await listExams();
    const draw = async () => {
      try {
        const results = await listResults(selectedExam);
        const rows = results.map((result) => [
          h("strong", { text: result.name }),
          h("span", { class: "small", text: result.identifier }),
          h("span", { class: "small", text: result.exam_name }),
          h("span", { class: "tabular", text: `${result.score} / ${result.max_score}` }),
          h("span", { class: "tabular", text: `${result.percent}%` }),
          h("span", { class: `chip ${result.passed ? "chip-ok" : "chip-warn"}`, text: result.passed ? "Lulus" : "Belum lulus" }),
          h("span", { class: "small muted", text: formatDateTime(result.submit_at) }),
          h("div", { class: "row" },
            button("Nilai esai", { onclick: () => gradeModal(result) }),
          ),
        ]);
        mount(
          h("div", { class: "toolbar" },
            h("div", { class: "field" }, h("label", { for: "exam-filter", text: "Ujian" }),
              examSelect(exams, selectedExam, (value) => { selectedExam = value; draw(); }, true)),
            button("Unduh CSV", {
              onclick: async () => {
                try {
                  const suffix = selectedExam ? `?exam_id=${encodeURIComponent(selectedExam)}` : "?csv=1";
                  const response = await adminApi(`results${suffix}${selectedExam ? "&csv=1" : ""}`, { raw: true });
                  downloadBlob("hasil-ujian.csv", await response.blob());
                  toast("CSV diunduh", "ok");
                } catch (error) {
                  toast(error.message, "error");
                }
              },
            }),
          ),
          table(["Nama", "Nomor induk", "Ujian", "Nilai", "Persentase", "Keputusan", "Waktu", "Aksi"], rows, "Belum ada hasil yang dikumpulkan."),
        );
      } catch (error) {
        mount(stateBox("Hasil gagal dimuat", error.message,
          button("Coba lagi", { onclick: () => renderResults() })));
      }
    };
    await draw();
  } catch (error) {
    mount(stateBox("Hasil gagal dimuat", error.message,
      button("Coba lagi", { onclick: () => renderResults() })));
  }
}

function gradeModal(result) {
  const qid = h("input", { type: "text", placeholder: "ID soal esai", required: true });
  const score = h("input", { type: "number", min: "0", max: "100", value: "0" });
  const note = h("textarea", { placeholder: "Catatan penilaian" });
  const close = modal({
    title: `Nilai esai ${result.name}`,
    content: [
      h("p", { class: "small muted", text: "Masukkan ID soal esai. ID soal tersedia di halaman Materi soal melalui tombol Ubah." }),
      field("ID soal", qid),
      field("Nilai", score),
      field("Catatan", note),
    ],
    actions: [
      button("Batal"),
      (() => {
        const save = button("Simpan nilai", { variant: "primary" });
        save.close = false;
        save.addEventListener("click", async () => {
          save.disabled = true;
          try {
            await adminApi("results", {
              method: "POST",
              body: { session_id: result.id, question_id: qid.value.trim(), score: Number(score.value), note: note.value.trim() },
            });
            toast("Nilai esai disimpan", "ok");
            close();
            renderResults();
          } catch (error) {
            toast(error.message, "error");
            save.disabled = false;
          }
        });
        return save;
      })(),
    ],
  });
}

// -------------------------------------------------------------- pengaturan

export async function renderSettings() {
  await page("admin/pengaturan", "Pengaturan", "Identitas aplikasi dan batas pengawasan sesi.",
    [() => adminApi("settings")], (settings) => {
      const appName = h("input", { type: "text", value: settings.app_name || "" });
      const welcome = h("textarea", { text: settings.welcome_message || "" });
      const contact = h("input", { type: "text", value: settings.support_contact || "" });
      const limit = h("input", { type: "number", min: "1", max: "100", value: String(settings.violation_limit || 8) });
      const showCountdown = h("input", { type: "checkbox", checked: settings.show_countdown ?? true });
      return [
        h("form", { class: "card", onsubmit: (event) => event.preventDefault() },
          field("Nama aplikasi", appName),
          field("Pesan sambutan", welcome),
          field("Kontak bantuan", contact),
          field("Batas pelanggaran sebelum ujian diakhiri", limit),
          h("div", { class: "row", style: "margin-bottom:16px" },
            h("label", { style: "display:flex;align-items:center;gap:8px" }, showCountdown, h("span", { text: "Tampilkan hitung mundur" }))),
          button("Simpan pengaturan", {
            variant: "primary", type: "submit",
            onclick: async (event) => {
              event.preventDefault();
              try {
                await adminApi("settings", {
                  method: "PUT",
                  body: {
                    app_name: appName.value.trim(),
                    welcome_message: welcome.value.trim(),
                    support_contact: contact.value.trim(),
                    violation_limit: Number(limit.value),
                    show_countdown: showCountdown.checked,
                  },
                });
                document.getElementById("brand-name").textContent = appName.value.trim() || "Ruang Ujian";
                toast("Pengaturan disimpan", "ok");
              } catch (error) {
                toast(error.message, "error");
              }
            },
          }),
        ),
      ];
    },
  );
}
