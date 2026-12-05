// Server pengembangan lokal. Kontrak endpoint identik dengan handler Rust.
// Bukan mode produksi: produksi memakai Vercel Functions + Redis.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const DATA_FILE = path.join(ROOT, "dev", "data.json");
const PORT = Number(process.env.PORT || 4173);

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const JWT_SECRET = process.env.JWT_SECRET || "rahasia-dev-local";

const readBody = (req) => new Promise((resolve) => {
  const parts = [];
  req.on("data", (chunk) => parts.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(parts).toString("utf8");
    try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
  });
});

const now = () => Date.now();
const id = () => crypto.randomUUID();
const sha = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const b64url = (value) => Buffer.from(value).toString("base64url");

function sign(claims) {
  const payload = b64url(JSON.stringify(claims));
  const signature = crypto.createHmac("sha256", JWT_SECRET).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function verify(token) {
  if (!token) return null;
  const [payload, signature] = String(token).replace(/^Bearer\s+/i, "").split(".");
  if (!payload || !signature) return null;
  const expected = crypto.createHmac("sha256", JWT_SECRET).update(payload).digest("base64url");
  if (signature !== expected) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (claims.ver !== 1 || claims.exp < now()) return null;
    return claims;
  } catch { return null; }
}

function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return seed(); }
}

let db = load();
function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function seed() {
  const t = now();
  const examId = id();
  const q = (text, options, answer, points, category) => ({
    id: id(), exam_id: examId, text, type: options.length === 1 ? "esai" : "single",
    options: options.map((text) => ({ text })), answer, explanation: "Periksa kembali konsep dasar materi.",
    category, points, order: 0,
  });
  const questions = [
    q("Berapakah hasil dari 7 × 8?", ["54", "56", "64", "48"], "56", 1, "Aritmetika"),
    q("Manakah yang termasuk bilangan prima?", ["12", "15", "17", "21"], "17", 1, "Bilangan"),
    q("Sinonim kata 'optimal' adalah?", ["maksimal", "minimal", "seimbang", "tetap"], "maksimal", 1, "Bahasa"),
    q("Protokol yang dipakai untuk mengirim halaman web adalah?", ["FTP", "HTTP", "SMTP", "SSH"], "HTTP", 1, "Teknologi"),
    q("Jelaskan perbedaan antara jadwal dan durasi ujian secara singkat!", ["Esai"], "", 2, "Esai"),
  ];
  questions.forEach((item, index) => { item.order = index; });
  const fresh = {
    users: [
      { id: id(), name: "Aisyah Rahma", identifier: "2024001", email: "aisyah@example.test", created_at: t },
      { id: id(), name: "Bima Saputra", identifier: "2024002", email: "bima@example.test", created_at: t },
    ],
    exams: [{
      id: examId, name: "Ujian Dasar Pemrograman", code: "DASAR2026",
      description: "Contoh ujian untuk mencoba seluruh alur aplikasi.",
      start_at: t - 60000, end_at: t + 30 * 86400000, duration_min: 30,
      question_count: 0, random_questions: true, random_options: true,
      pass_score: 60, result_mode: "langsung", results_published: true,
      status: "published", created_at: t,
    }],
    questions,
    sessions: [],
    settings: {
      app_name: "Ruang Ujian", welcome_message: "Masukkan kode DASAR2026 dan identitas 2024001 untuk mencoba.",
      support_contact: "", violation_limit: 8, show_countdown: true,
    },
  };
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(fresh, null, 2));
  return fresh;
}

const send = (res, status, value, headers = {}) => {
  const body = typeof value === "string" ? value : JSON.stringify(value);
  res.writeHead(status, {
    "content-type": typeof value === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(body);
};
const ok = (res, data, status = 200) => send(res, status, { ok: true, data });
const fail = (res, status, code, message) => send(res, status, { ok: false, error: code, message });

function isAdmin(req) {
  return verify(req.headers.authorization)?.role === "admin";
}

function findSession(token) {
  return db.sessions.find((s) => s.token_hash === sha(token));
}

function bound(req, session) {
  const ua = String(req.headers["user-agent"] || "");
  if (session.ua_hash && session.ua_hash !== sha(ua)) return false;
  if (session.ip_hash && session.ip_hash !== sha(req.socket.remoteAddress || "")) return false;
  return true;
}

function orderValue(seed, value) { return sha(`${seed}::${value}`); }

function publicQuestion(question, seed, position) {
  const options = [...question.options].sort((a, b) =>
    orderValue(seed, `${position}:${a.text}`).localeCompare(orderValue(seed, `${position}:${b.text}`)));
  return {
    id: question.id, position, text: question.text, type: question.type,
    category: question.category, points: question.points,
    options: options.map((o, index) => ({ key: String.fromCharCode(65 + index), text: o.text })),
  };
}

function grade(question, answer) {
  if (question.type === "esai") return null;
  const points = question.points || 1;
  if (question.type === "multiple") {
    const a = new Set(Array.isArray(answer) ? answer : []);
    const b = new Set(Array.isArray(question.answer) ? question.answer : []);
    return a.size === b.size && [...a].every((v) => b.has(v)) ? points : 0;
  }
  return answer === question.answer ? points : 0;
}

function scoreOf(answers, questions, manual = {}) {
  let total = 0;
  let maximum = 0;
  for (const question of questions) {
    maximum += question.points || 1;
    const automatic = grade(question, answers[question.id]);
    if (automatic !== null) total += automatic;
    else total += Number(manual[question.id] || 0);
  }
  return [total, maximum];
}

function finishSession(session, status) {
  const questions = session.order.map((qid) => db.questions.find((q) => q.id === qid)).filter(Boolean);
  const [score, maxScore] = scoreOf(session.answers, questions, session.manual_scores || {});
  session.score = score;
  session.max_score = maxScore;
  session.submit_at = now();
  session.status = status;
  save();
  return { score, max_score: maxScore, status };
}

async function handleApi(req, res, url) {
  const pathname = url.pathname.replace(/^\/api\/?/, "");
  const method = req.method;
  const body = await readBody(req);
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");

  if (pathname === "health" && method === "GET") {
    return ok(res, { status: "hidup", versi: "1.0.0-dev", waktu_server: now() });
  }

  // Hanya untuk pengujian lokal: mengembalikan data contoh ke kondisi awal.
  if (pathname === "reset" && method === "POST") {
    db = seed();
    return ok(res, { reset: true });
  }

  if (pathname === "auth" && method === "POST") {
    if (body.action === "admin_login") {
      if (body.password !== ADMIN_PASSWORD) return fail(res, 401, "wrong_password", "Kata sandi tidak sesuai");
      return ok(res, { token: sign({ sub: "admin", role: "admin", ver: 1, iat: now(), exp: now() + 8 * 3600000 }), expires_at: now() + 8 * 3600000 });
    }
    if (body.action === "join") {
      const code = String(body.code || "").toUpperCase();
      const name = String(body.name || "").trim();
      const identifier = String(body.identifier || "").trim().toUpperCase();
      if (!code || !name || !identifier) return fail(res, 400, "incomplete", "Lengkapi kode, nama, dan nomor induk");
      const exam = db.exams.find((e) => e.code === code);
      if (!exam) return fail(res, 404, "exam_not_found", "Kode ujian tidak ditemukan");
      if (exam.status !== "published") return fail(res, 403, "exam_not_open", "Ujian belum dibuka");
      if (now() < exam.start_at) return fail(res, 403, "exam_not_started", "Ujian belum dimulai");
      if (now() > exam.end_at) return fail(res, 403, "exam_ended", "Jendela ujian sudah ditutup");
      const previous = db.sessions.find((s) => s.exam_id === exam.id && s.identifier === identifier);
      if (previous?.submit_at) return fail(res, 409, "already_submitted", "Sesi ini sudah menyelesaikan ujian");
      if (previous?.status === "active") return fail(res, 409, "session_active", "Sesi masih aktif. Gunakan tautan ujian sebelumnya.");
      let user = db.users.find((u) => u.identifier === identifier);
      if (!user) {
        user = { id: id(), name, identifier, email: "", created_at: now() };
        db.users.push(user);
      }
      let questions = db.questions.filter((q) => q.exam_id === exam.id);
      if (!questions.length) return fail(res, 409, "no_questions", "Ujian ini belum memiliki soal");
      const sessionToken = crypto.randomBytes(32).toString("hex");
      const seed = crypto.randomBytes(16).toString("hex");
      questions = exam.random_questions
        ? [...questions].sort((a, b) => orderValue(seed, a.id).localeCompare(orderValue(seed, b.id)))
        : [...questions].sort((a, b) => a.order - b.order);
      if (exam.question_count > 0) questions = questions.slice(0, exam.question_count);
      const deadline = now() + exam.duration_min * 60000;
      const session = {
        id: id(), exam_id: exam.id, exam_name: exam.name, user_id: user.id,
        name, identifier, token_hash: sha(sessionToken), ua_hash: sha(String(req.headers["user-agent"] || "")),
        ip_hash: "", start_at: now(), deadline, order: questions.map((q) => q.id), opt_seed: seed,
        answers: {}, manual_scores: {}, events: [], last_seen: now(), submit_at: null,
        score: null, max_score: null, status: "active",
      };
      db.sessions.push(session);
      save();
      return ok(res, {
        token: sessionToken, server_time: now(), deadline, total_soal: questions.length,
        ujian: { id: exam.id, nama: exam.name, durasi_menit: exam.duration_min, acak_opsi: exam.random_options },
      }, 201);
    }
    if (body.action === "logout") {
      const session = findSession(token);
      if (!session) return fail(res, 404, "session_not_found", "Sesi tidak ditemukan");
      if (!session.submit_at) session.status = "abandoned";
      save();
      return ok(res, { status: "ditinggalkan" });
    }
    return fail(res, 400, "unknown_action", "Aksi tidak dikenal");
  }

  if (pathname === "exams") {
    if (!isAdmin(req)) return fail(res, 401, "unauthorized", "Token admin dibutuhkan");
    if (method === "GET") {
      const found = db.exams.find((e) => e.id === url.searchParams.get("id"));
      return ok(res, found || [...db.exams].sort((a, b) => a.created_at - b.created_at));
    }
    if (method === "POST" && body.action === "publish") {
      const exam = db.exams.find((e) => e.id === body.id);
      if (!exam) return fail(res, 404, "not_found", "Ujian tidak ditemukan");
      exam.status = body.publish ? "published" : "draft";
      save();
      return ok(res, exam);
    }
    if (method === "POST" || method === "PUT") {
      if (method === "POST" && db.exams.some((e) => e.code === String(body.code || "").toUpperCase())) {
        return fail(res, 409, "duplicate_code", "Kode ujian sudah dipakai");
      }
      const old = db.exams.find((e) => e.id === body.id);
      const exam = {
        id: old?.id || id(), name: String(body.name || "").trim(), code: String(body.code || "").trim().toUpperCase(),
        description: String(body.description || "").trim(), start_at: Number(body.start_at), end_at: Number(body.end_at),
        duration_min: Number(body.duration_min) || 60, question_count: Number(body.question_count) || 0,
        random_questions: Boolean(body.random_questions), random_options: Boolean(body.random_options),
        pass_score: Number(body.pass_score) || 0, result_mode: body.result_mode || "skor",
        results_published: Boolean(body.results_published), status: old?.status || "draft",
        created_at: old?.created_at || now(),
      };
      if (exam.name.length < 3 || exam.code.length < 4 || exam.end_at <= exam.start_at) {
        return fail(res, 400, "invalid", "Periksa nama, kode, dan jendela waktu ujian");
      }
      if (old) db.exams[db.exams.indexOf(old)] = exam; else db.exams.push(exam);
      save();
      return ok(res, exam, method === "POST" ? 201 : 200);
    }
    if (method === "DELETE") {
      const examId = url.searchParams.get("id");
      db.exams = db.exams.filter((e) => e.id !== examId);
      const removed = db.questions.filter((q) => q.exam_id === examId).map((q) => q.id);
      db.questions = db.questions.filter((q) => q.exam_id !== examId);
      void removed;
      save();
      return ok(res, { id: examId, deleted: true });
    }
  }

  if (pathname === "questions") {
    if (!isAdmin(req)) return fail(res, 401, "unauthorized", "Token admin dibutuhkan");
    if (method === "GET") {
      const examId = url.searchParams.get("exam_id");
      return ok(res, db.questions.filter((q) => q.exam_id === examId).sort((a, b) => a.order - b.order));
    }
    if (method === "POST" && body.action === "bulk") {
      let inserted = 0; let skipped = 0;
      for (const item of body.items || []) {
        const options = (item.options || []).map((o) => ({ text: typeof o === "string" ? o : o.text }));
        if (!item.text || (item.type !== "esai" && options.length < 2)) { skipped++; continue; }
        db.questions.push({
          id: id(), exam_id: body.exam_id, text: String(item.text), type: item.type || "single",
          options, answer: item.type === "multiple" ? item.answer || [] : item.answer || "",
          explanation: item.explanation || "", category: item.category || "",
          points: Number(item.points) || 1, order: db.questions.length,
        });
        inserted++;
      }
      save();
      return ok(res, { inserted, skipped });
    }
    if (method === "POST" || method === "PUT") {
      const options = (body.options || []).map((o) => ({ text: typeof o === "string" ? o : o.text })).filter((o) => o.text);
      const kind = body.type || "single";
      if (!["single", "multiple", "true_false", "esai"].includes(kind)) return fail(res, 400, "invalid_type", "Jenis soal tidak dikenal");
      if (kind !== "esai" && options.length < 2) return fail(res, 400, "invalid_options", "Minimal dua pilihan");
      const answer = kind === "esai" ? "" : (Array.isArray(body.answer) ? body.answer : [body.answer].filter(Boolean));
      const texts = options.map((o) => o.text);
      const given = Array.isArray(answer) ? answer : [answer];
      if (kind !== "esai" && given.some((a) => !texts.includes(a))) return fail(res, 400, "invalid_answer", "Kunci harus sama dengan pilihan");
      const old = db.questions.find((q) => q.id === body.id);
      const question = {
        id: old?.id || id(), exam_id: body.exam_id || old?.exam_id, text: String(body.text || "").trim(),
        type: kind, options, answer: kind === "multiple" ? given : given[0] || "",
        explanation: String(body.explanation || ""), category: String(body.category || ""),
        points: Number(body.points) || 1, order: old?.order ?? db.questions.length,
      };
      if (old) db.questions[db.questions.indexOf(old)] = question; else db.questions.push(question);
      save();
      return ok(res, question, method === "POST" ? 201 : 200);
    }
    if (method === "DELETE") {
      db.questions = db.questions.filter((q) => q.id !== url.searchParams.get("id"));
      save();
      return ok(res, { id: url.searchParams.get("id"), deleted: true });
    }
  }

  if (pathname === "users") {
    if (!isAdmin(req)) return fail(res, 401, "unauthorized", "Token admin dibutuhkan");
    if (method === "GET") return ok(res, db.users);
    if (method === "POST" && body.action === "bulk") {
      let inserted = 0; let skipped = 0;
      for (const item of body.items || []) {
        if (!item.name || !item.identifier || db.users.some((u) => u.identifier === String(item.identifier).toUpperCase())) { skipped++; continue; }
        db.users.push({ id: id(), name: String(item.name), identifier: String(item.identifier).toUpperCase(), email: item.email || "", created_at: now() });
        inserted++;
      }
      save();
      return ok(res, { inserted, skipped });
    }
    if (method === "POST") {
      const identifier = String(body.identifier || "").trim().toUpperCase();
      if (db.users.some((u) => u.identifier === identifier)) return fail(res, 409, "duplicate", "Nomor induk sudah terdaftar");
      const user = { id: id(), name: String(body.name || "").trim(), identifier, email: String(body.email || ""), created_at: now() };
      db.users.push(user);
      save();
      return ok(res, user, 201);
    }
    if (method === "DELETE") {
      db.users = db.users.filter((u) => u.id !== url.searchParams.get("id"));
      save();
      return ok(res, { deleted: true });
    }
  }

  if (pathname === "sessions") {
    if (method === "GET") {
      const sessionToken = url.searchParams.get("token");
      if (sessionToken) {
        const session = findSession(sessionToken);
        if (!session) return fail(res, 404, "session_not_found", "Sesi tidak ditemukan");
        if (!bound(req, session)) return fail(res, 403, "binding_mismatch", "Sesi tidak cocok dengan perangkat ini");
        if (!session.submit_at && now() > session.deadline) finishSession(session, "timeout");
        if (session.submit_at) return ok(res, { status: session.status });
        const questions = session.order
          .map((qid, position) => {
            const question = db.questions.find((q) => q.id === qid);
            return question ? publicQuestion(question, session.opt_seed, position) : null;
          })
          .filter(Boolean);
        return ok(res, {
          status: session.status, token: sessionToken, deadline: session.deadline, server_time: now(),
          answers: session.answers, events_count: session.events.length,
          name: session.name, exam_name: session.exam_name, questions,
        });
      }
      if (!isAdmin(req)) return fail(res, 401, "unauthorized", "Token admin dibutuhkan");
      let sessions = [...db.sessions];
      const examId = url.searchParams.get("exam_id");
      if (examId) sessions = sessions.filter((s) => s.exam_id === examId);
      sessions.sort((a, b) => a.start_at - b.start_at);
      return ok(res, sessions);
    }
    if (method === "POST") {
      const session = findSession(token);
      if (!session) return fail(res, 404, "session_not_found", "Sesi tidak ditemukan");
      if (!bound(req, session)) return fail(res, 403, "binding_mismatch", "Sesi tidak cocok dengan perangkat ini");
      if (session.submit_at) return fail(res, 409, "already_finished", "Sesi sudah selesai");
      if (now() > session.deadline) return ok(res, finishSession(session, "timeout"));
      const action = body.action;
      if (action === "answer") {
        const qid = session.order[Number(body.index)];
        if (!qid) return fail(res, 400, "invalid_index", "Nomor soal tidak valid");
        if (body.value === null || body.value === "" || (Array.isArray(body.value) && !body.value.length)) {
          return fail(res, 400, "empty_answer", "Jawaban kosong");
        }
        session.answers[qid] = body.value;
        session.last_seen = now();
        save();
        return ok(res, { saved: true, answered: Object.keys(session.answers).length, server_time: now() });
      }
      if (action === "event") {
        const allowed = ["blur", "hidden", "fullscreen_exit", "copy", "paste", "cut", "contextmenu", "devtools"];
        if (!allowed.includes(body.type)) return fail(res, 400, "invalid_event", "Jenis peristiwa tidak dikenal");
        session.events.push({ type: body.type, at: now() });
        session.last_seen = now();
        const limit = db.settings.violation_limit || 8;
        if (session.events.length >= limit) return ok(res, { recorded: true, count: session.events.length, terminated: true, ...finishSession(session, "flagged") });
        save();
        return ok(res, { recorded: true, count: session.events.length, terminated: false });
      }
      if (action === "heartbeat") {
        session.last_seen = now();
        save();
        return ok(res, { alive: true, server_time: now() });
      }
      if (action === "finish") return ok(res, finishSession(session, "done"));
      return fail(res, 400, "unknown_action", "Aksi tidak dikenal");
    }
  }

  if (pathname === "results") {
    const sessionToken = url.searchParams.get("token");
    if (method === "GET" && sessionToken) {
      const session = findSession(sessionToken);
      if (!session) return fail(res, 404, "session_not_found", "Sesi tidak ditemukan");
      const exam = db.exams.find((e) => e.id === session.exam_id) || {};
      if (!session.submit_at) return ok(res, { status: "pending", message: "Ujian belum selesai. Kumpulkan jawaban terlebih dahulu." });
      if (exam.result_mode === "tertutup" && !exam.results_published) {
        return ok(res, { status: "menunggu", message: "Hasil belum dipublikasikan oleh penguji." });
      }
      const questions = session.order.map((qid) => db.questions.find((q) => q.id === qid)).filter(Boolean);
      const [score, maximum] = scoreOf(session.answers, questions, session.manual_scores || {});
      const pct = maximum ? Math.round((score / maximum) * 100) : 0;
      const rows = exam.result_mode === "langsung" ? questions.map((question, index) => {
        const answer = session.answers[question.id];
        const automatic = grade(question, answer);
        return {
          position: index + 1, text: question.text, type: question.type, options: question.options,
          answer, correct_answer: question.answer, correct: automatic,
          earned: automatic ?? Number(session.manual_scores?.[question.id] || 0),
          points: question.points, explanation: question.explanation, manual: automatic === null,
        };
      }) : [];
      return ok(res, {
        status: "selesai", score, max_score: maximum, percent: pct, passed: pct >= (exam.pass_score || 0),
        pass_score: exam.pass_score || 0, detail: exam.result_mode === "langsung",
        name: session.name, exam_name: session.exam_name, submit_at: session.submit_at,
        rows, violations: session.events.length,
      });
    }
    if (method === "GET") {
      if (!isAdmin(req)) return fail(res, 401, "unauthorized", "Token admin dibutuhkan");
      const examId = url.searchParams.get("exam_id");
      const rows = db.sessions.filter((s) => s.submit_at && (!examId || s.exam_id === examId)).map((s) => {
        const pct = s.max_score ? Math.round((s.score / s.max_score) * 100) : 0;
        const exam = db.exams.find((e) => e.id === s.exam_id) || {};
        const user = db.users.find((u) => u.identifier === s.identifier) || {};
        return {
          id: s.id, session_id: s.id, name: s.name, identifier: s.identifier, email: user.email || "",
          exam_id: s.exam_id, exam_name: s.exam_name, score: s.score, max_score: s.max_score,
          percent: pct, passed: pct >= (exam.pass_score || 0), status: s.status,
          submit_at: s.submit_at, duration_sec: Math.floor((s.submit_at - s.start_at) / 1000),
          violations: s.events.length, answers: s.answers,
        };
      }).sort((a, b) => a.submit_at - b.submit_at);
      if (url.searchParams.get("csv") === "1") {
        const lines = ["Nama,Nomor Induk,Email,Ujian,Nilai,Maksimal,Persentase,Status,Waktu Selesai,Pelanggaran"];
        const cell = (v) => `"${String(v ?? "").replace(/[\r\n]/g, " ").replace(/"/g, '""')}"`;
        for (const r of rows) lines.push([
          cell(r.name), cell(r.identifier), cell(r.email), cell(r.exam_name), cell(r.score), cell(r.max_score),
          cell(r.percent), cell(r.status), cell(new Date(r.submit_at).toISOString()), cell(r.violations),
        ].join(","));
        return send(res, 200, "\ufeff" + lines.join("\n"), {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="hasil-ujian.csv"',
        });
      }
      return ok(res, rows);
    }
    if (method === "POST") {
      if (!isAdmin(req)) return fail(res, 401, "unauthorized", "Token admin dibutuhkan");
      const session = db.sessions.find((s) => s.id === body.session_id);
      if (!session) return fail(res, 404, "not_found", "Sesi tidak ditemukan");
      session.manual_scores = session.manual_scores || {};
      session.manual_scores[body.question_id] = Number(body.score);
      const questions = session.order.map((qid) => db.questions.find((q) => q.id === qid)).filter(Boolean);
      const [total, maximum] = scoreOf(session.answers, questions, session.manual_scores);
      session.score = total;
      session.max_score = maximum;
      save();
      return ok(res, { score: total, max_score: maximum });
    }
  }

  if (pathname === "settings") {
    if (method === "GET") {
      if (isAdmin(req)) return ok(res, db.settings);
      const { app_name, welcome_message, support_contact } = db.settings;
      return ok(res, { app_name, welcome_message, support_contact });
    }
    if (method === "PUT" && isAdmin(req)) {
      db.settings = { ...db.settings, app_name: String(body.app_name || ""), welcome_message: String(body.welcome_message || ""), support_contact: String(body.support_contact || ""), violation_limit: Number(body.violation_limit) || 8, show_countdown: Boolean(body.show_countdown) };
      save();
      return ok(res, db.settings);
    }
  }

  return fail(res, 404, "not_found", "Endpoint tidak ditemukan");
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json",
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/")) {
    try { await handleApi(req, res, url); }
    catch (error) { fail(res, 500, "server_error", error.message); }
    return;
  }
  const relative = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
  const filePath = path.join(PUBLIC, path.normalize(relative).replace(/^(\.\.(\/|\\|$))+/, ""));
  if (!filePath.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  fs.readFile(filePath, (error, content) => {
    if (error) { send(res, 404, "Tidak ditemukan"); return; }
    res.writeHead(200, { "content-type": MIME[path.extname(filePath)] || "application/octet-stream" });
    res.end(content);
  });
}).listen(PORT, () => {
  console.log(`Dev server siap di http://localhost:${PORT}`);
  console.log(`Admin: admin123 | Kode ujian: DASAR2026 | Peserta: 2024001`);
});
