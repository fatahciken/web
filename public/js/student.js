import {
  api, store, h, heading, nav, mount, button, toast, modal, confirmAction,
  loading, stateBox, formatDateTime, formatDuration, navigate,
} from "./core.js";

let active = null;

function cleanup() {
  if (!active) return;
  active.timers.forEach((id) => window.clearInterval(id));
  active.handlers.forEach(([target, type, fn]) => target.removeEventListener(type, fn));
  active = null;
}

function report(type) {
  if (!active) return;
  api("sessions", {
    method: "POST",
    token: store.sessionToken,
    body: { action: "event", type },
  }).then((data) => {
    if (!active) return;
    active.violations = data.count;
    const counter = document.getElementById("violation-count");
    if (counter) counter.textContent = String(data.count);
    if (data.terminated) {
      toast("Batas pelanggaran tercapai. Ujian diakhiri sistem.", "error");
      finish(true);
    } else {
      toast(`Peristiwa tercatat: ${labelFor(type)} (${data.count})`, "error");
    }
  }).catch((error) => toast(error.message, "error"));
}

function labelFor(type) {
  return ({
    blur: "perpindahan jendela",
    hidden: "tab disembunyikan",
    fullscreen_exit: "keluar layar penuh",
    copy: "menyalin",
    paste: "menempel",
    cut: "memotong",
    contextmenu: "klik kanan",
    devtools: "alat pengembang",
  })[type] || type;
}

function watch(target, type, fn) {
  target.addEventListener(type, fn);
  active.handlers.push([target, type, fn]);
}

function attachGuards() {
  watch(document, "visibilitychange", () => {
    if (document.hidden) report("hidden");
  });
  watch(window, "blur", () => report("blur"));
  watch(document, "fullscreenchange", () => {
    if (!document.fullscreenElement) report("fullscreen_exit");
  });
  watch(document, "contextmenu", (event) => {
    event.preventDefault();
    report("contextmenu");
  });
  ["copy", "cut", "paste"].forEach((type) => {
    watch(document, type, (event) => {
      event.preventDefault();
      report(type);
    });
  });
  watch(document, "keydown", (event) => {
    const key = event.key.toLowerCase();
    if (key === "f12" || (event.ctrlKey && event.shiftKey && ["i", "j", "c"].includes(key)) ||
        (event.ctrlKey && key === "u")) {
      event.preventDefault();
      report("devtools");
    }
  });
}

function answerValue(question, id) {
  const current = active.answers[id];
  if (question.type === "multiple") return Array.isArray(current) ? current : [];
  return typeof current === "string" ? current : "";
}

function normalized(question, id) {
  const value = answerValue(question, id);
  if (question.type === "multiple") return value.length ? value : null;
  return value === "" ? null : value;
}

function saveAnswer(question, id) {
  const value = normalized(question, id);
  if (value === null) return;
  active.answers[id] = value;
  updateGrid();
  window.clearTimeout(active.pending[id]);
  active.pending[id] = window.setTimeout(async () => {
    try {
      await api("sessions", {
        method: "POST",
        token: store.sessionToken,
        body: { action: "answer", index: question.position, value },
      });
    } catch (error) {
      toast(`Jawaban belum tersimpan: ${error.message}`, "error");
    }
  }, 420);
}

function updateGrid() {
  document.querySelectorAll("[data-question-number]").forEach((node) => {
    const id = node.dataset.questionId;
    const value = normalized({ type: node.dataset.questionType }, id);
    node.dataset.answered = value !== null ? "true" : "false";
  });
}

function renderQuestion() {
  const question = active.questions[active.current];
  if (!question) return;
  const box = document.getElementById("question-box");
  while (box.firstChild) box.removeChild(box.firstChild);
  box.append(
    h("p", { class: "small muted", text: `Soal ${question.position + 1} dari ${active.questions.length}${question.category ? ` - ${question.category}` : ""}` }),
    h("p", { class: "question-text", text: question.text }),
  );

  const id = question.id;
  if (question.type === "esai") {
    const area = h("textarea", {
      id: "essay-answer",
      placeholder: "Tulis jawaban Anda di sini",
      oninput: () => {
        active.answers[id] = area.value;
        updateGrid();
        saveAnswer(question, id);
      },
    });
    area.value = active.answers[id] || "";
    box.append(h("div", { class: "answer-box" },
      h("p", { class: "small muted", text: "Jawaban esai dinilai manual oleh penguji." }), area));
    return;
  }

  const selected = answerValue(question, id);
  const list = h("div", { class: "option-list" });
  for (const option of question.options) {
    const isSelected = question.type === "multiple"
      ? selected.includes(option.text)
      : selected === option.text;
    const control = h("button", {
      type: "button",
      class: "option",
      "data-selected": String(isSelected),
      onclick: () => {
        if (question.type === "multiple") {
          const values = answerValue(question, id);
          active.answers[id] = values.includes(option.text)
            ? values.filter((v) => v !== option.text)
            : [...values, option.text];
        } else {
          active.answers[id] = option.text;
        }
        renderQuestion();
        saveAnswer(question, id);
      },
    },
      h("span", { class: "option-key", "aria-hidden": "true", text: option.key }),
      h("span", { text: option.text }),
    );
    list.append(control);
  }
  box.append(list);

  if (question.type === "multiple") {
    box.append(h("p", { class: "field-hint", text: "Pilih lebih dari satu jawaban jika diperlukan." }));
  }
}

function goto(position) {
  if (!active || position < 0 || position >= active.questions.length) return;
  active.current = position;
  document.querySelectorAll("[data-question-number]").forEach((node) => {
    if (Number(node.dataset.questionNumber) === position) node.setAttribute("aria-current", "true");
    else node.removeAttribute("aria-current");
  });
  renderQuestion();
  const card = document.getElementById("question-card");
  if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function finish(forced = false) {
  if (!active) return;
  const submit = async () => {
    const data = await api("sessions", {
      method: "POST",
      token: store.sessionToken,
      body: { action: "finish" },
    });
    cleanup();
    toast(`Ujian selesai. Nilai ${data.score} dari ${data.max_score}.`, "ok");
    navigate("hasil");
  };
  if (forced) {
    await submit();
    return;
  }
  confirmAction({
    title: "Kumpulkan jawaban",
    message: "Sesi akan dikunci. Jawaban yang belum tersimpan tetap dikirim oleh server berdasarkan perubahan terakhir. Lanjutkan?",
    confirmText: "Kumpulkan sekarang",
    onConfirm: submit,
  });
}

export async function renderUjian() {
  cleanup();
  nav(false);
  heading("Pengerjaan ujian", "Waktunya ditentukan server. Perpindahan jendela dan percobaan menyalin dicatat.");
  mount(loading("Menyiapkan sesi ujian"));

  const token = store.sessionToken;
  if (!token) {
    mount(stateBox("Belum ada sesi", "Masukkan kode ujian terlebih dahulu.",
      button("Ke halaman masuk", { onclick: () => navigate("masuk") })));
    return;
  }

  let data;
  try {
    data = await api(`sessions?token=${encodeURIComponent(token)}`);
  } catch (error) {
    mount(stateBox("Sesi gagal dimuat", error.message,
      button("Coba lagi", { onclick: () => renderUjian() })));
    return;
  }
  if (data.status !== "active") {
    navigate("hasil");
    return;
  }
  if (!data.questions.length) {
    mount(stateBox("Belum ada soal", "Penguji belum menambahkan soal untuk ujian ini."));
    return;
  }

  active = {
    questions: data.questions,
    answers: { ...data.answers },
    current: 0,
    deadline: data.deadline,
    offset: data.server_time - Date.now(),
    violations: data.events_count,
    pending: {},
    timers: [],
    handlers: [],
    finished: false,
  };

  heading(`Ujian: ${data.exam_name}`, `Nama peserta: ${data.name}. Selesaikan sebelum waktu habis.`);
  const timer = h("strong", { class: "timer tabular", id: "timer", "aria-live": "off", text: "--:--" });
  const counter = h("span", { class: "tabular", id: "violation-count", text: String(active.violations) });
  const grid = h("div", { class: "question-grid" });
  active.questions.forEach((question) => {
    grid.append(h("button", {
      type: "button",
      class: "question-number",
      "data-question-number": String(question.position),
      "data-question-id": question.id,
      "data-question-type": question.type,
      "data-answered": "false",
      text: String(question.position + 1),
      "aria-label": `Buka soal ${question.position + 1}`,
      onclick: () => goto(question.position),
    }));
  });

  const prev = button("Sebelumnya", { onclick: () => goto(active.current - 1) });
  const next = button("Berikutnya", { variant: "primary", onclick: () => goto(active.current + 1) });
  const fullscreen = button("Aktifkan layar penuh", {
    onclick: async () => {
      try {
        await document.documentElement.requestFullscreen();
        toast("Layar penuh aktif", "ok");
      } catch {
        toast("Browser menolak layar penuh. Tetap gunakan satu tab selama ujian.", "error");
      }
    },
  });

  mount(
    h("div", { class: "exam-bar" },
      h("div", {}, h("div", { class: "small muted", text: "Sisa waktu" }), timer),
      h("div", { class: "row" },
        h("span", { class: "small muted", text: "Peristiwa tercatat:" }), counter,
        fullscreen,
        button("Kumpulkan", { variant: "danger", onclick: () => finish(false) }),
      ),
    ),
    h("div", { class: "split" },
      h("div", { class: "stack" },
        h("section", { class: "card", id: "question-card" }, h("div", { id: "question-box" })),
        h("div", { class: "row" }, prev, next),
      ),
      h("aside", { class: "card card-tight" },
        h("h2", { text: "Navigasi soal" }),
        h("p", { class: "small muted", text: "Hijau menandakan jawaban sudah diisi." }),
        grid,
      ),
    ),
  );

  updateGrid();
  goto(0);

  active.timers.push(window.setInterval(() => {
    if (!active) return;
    const remaining = active.deadline - (Date.now() + active.offset);
    if (remaining <= 0) {
      timer.textContent = "00:00";
      if (!active.finished) {
        active.finished = true;
        finish(true);
      }
      return;
    }
    timer.textContent = formatDuration(remaining / 1000);
    timer.classList.toggle("timer-danger", remaining < 300000);
  }, 1000));

  active.timers.push(window.setInterval(() => {
    api("sessions", {
      method: "POST",
      token: store.sessionToken,
      body: { action: "heartbeat" },
    }).catch(() => {});
  }, 20000));

  attachGuards();

  modal({
    title: "Sebelum mengerjakan",
    content: [
      h("p", { class: "small", text: "Waktu dihitung sejak sesi dibuat di server, termasuk saat Anda membaca petunjuk ini." }),
      h("p", { class: "small", text: "Jangan berpindah tab, menyalin teks, atau membuka alat pengembang. Setiap peristiwa dicatat dan batas tertentu mengakhiri ujian otomatis." }),
      h("p", { class: "small muted", text: "Jawaban disimpan otomatis beberapa ratus milidetik setelah Anda memilih." }),
    ],
    actions: [button("Saya mengerti", { variant: "primary" })],
  });
}

export async function renderHasil() {
  cleanup();
  nav(false);
  heading("Hasil ujian", "Nilai dihitung server dari jawaban yang tersimpan.");
  const token = store.sessionToken;
  if (!token) {
    mount(stateBox("Belum ada sesi", "Masukkan kode ujian terlebih dahulu.",
      button("Ke halaman masuk", { onclick: () => navigate("masuk") })));
    return;
  }
  mount(loading("Mengambil hasil"));
  let data;
  try {
    data = await api(`results?token=${encodeURIComponent(token)}`);
  } catch (error) {
    mount(stateBox("Hasil gagal dimuat", error.message,
      button("Coba lagi", { onclick: () => renderHasil() })));
    return;
  }
  if (data.status !== "selesai") {
    mount(stateBox(data.status === "menunggu" ? "Menunggu publikasi" : "Ujian belum selesai", data.message,
      button("Kembali ke ujian", { onclick: () => navigate("ujian") })));
    return;
  }

  const answerText = (value) => {
    if (Array.isArray(value)) return value.join(", ");
    return value || "Tidak dijawab";
  };

  mount(
    h("div", { class: "stack" },
      h("section", { class: "result-hero" },
        h("p", { class: "small muted", text: `${data.exam_name} - ${data.name}` }),
        h("div", { class: "result-headline" },
          h("div", {}, h("div", { class: "result-score tabular", text: String(data.score) }),
            h("p", { class: "small muted", text: `dari ${data.max_score} poin` })),
          h("div", { class: "stack", style: "align-items:flex-end" },
            h("span", { class: `chip ${data.passed ? "chip-ok" : "chip-warn"}`, text: data.passed ? "Lulus" : "Belum lulus" }),
            h("span", { class: "small muted", text: `${data.percent}% - batas lulus ${data.pass_score}%` }),
          ),
        ),
        h("p", { class: "small muted", text: `Dikumpulkan ${formatDateTime(data.submit_at)}. Peristiwa pengawasan: ${data.violations}.` }),
      ),
      data.detail
        ? h("section", { class: "card" },
            h("h2", { text: "Pembahasan" }),
            ...data.rows.map((row) => h("div", { class: "result-row" },
              h("div", { class: "result-headline" },
                h("strong", { text: `${row.position}. ${row.text}` }),
                row.manual
                  ? h("span", { class: "chip", text: "Menunggu penilaian" })
                  : h("span", { class: `chip ${row.correct === true || (typeof row.correct === "number" && row.correct > 0) ? "chip-ok" : "chip-warn"}`,
                      text: typeof row.correct === "number" && row.correct > 0 ? "Benar" : "Salah" }),
              ),
              h("p", { class: "small", text: `Jawaban Anda: ${answerText(row.answer)}` }),
              row.correct_answer !== null && row.correct_answer !== undefined
                ? h("p", { class: "small muted", text: `Kunci: ${answerText(row.correct_answer)}` })
                : null,
              h("p", { class: "small muted", text: `Perolehan ${row.earned} dari ${row.points} poin.` }),
              row.explanation ? h("p", { class: "small", text: row.explanation }) : null,
            )),
          )
        : h("p", { class: "small muted", text: "Penguji memilih hanya menampilkan skor untuk ujian ini." }),
      h("div", { class: "row" },
        button("Kembali ke masuk", { onclick: () => { cleanup(); store.clearSession(); navigate("masuk"); } }),
      ),
    ),
  );
}
