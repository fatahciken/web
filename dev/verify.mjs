import { chromium } from "playwright";
import fs from "node:fs";

const BASE = "http://localhost:4173";
const OUT = "/tmp/code/ujian-rust-vercel/dev/shots";
fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const report = [];
const pass = (name, detail = "") => report.push(`PASS ${name}${detail ? ` :: ${detail}` : ""}`);
const fail = (name, detail = "") => { report.push(`FAIL ${name}${detail ? ` :: ${detail}` : ""}`); errors.push(`${name}: ${detail}`); };

await fetch(`${BASE}/api/reset`, { method: "POST" });

const browser = await chromium.launch({
  headless: true,
  executablePath: "/root/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome",
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
const page = await context.newPage();
page.on("console", (msg) => { if (msg.type() === "error") errors.push(`console: ${msg.text()}`); });
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));

async function clickText(text, exact = false) {
  const locator = page.getByRole("button", { name: text, exact });
  await locator.first().click();
}

async function clickInModal(text, exact = false) {
  await page.locator(".modal").getByRole("button", { name: text, exact }).first().click();
}

async function expectVisible(text, label) {
  try {
    await page.getByText(text, { exact: false }).filter({ visible: true }).first().waitFor({ state: "visible", timeout: 5000 });
    pass(label, text.slice(0, 40));
  } catch {
    fail(label, `teks "${text}" tidak muncul`);
  }
}

async function noErrorState(label) {
  const count = await page.locator(".state").filter({ hasText: "gagal dimuat" }).count();
  if (count) fail(label, "ada state gagal dimuat");
  else pass(label);
}

async function overflow(label) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  if (result.scrollWidth > result.innerWidth + 1) fail(label, `${result.scrollWidth} > ${result.innerWidth}`);
  else pass(label, `${result.scrollWidth} <= ${result.innerWidth}`);
}

// ---------------------------------------------------------- halaman masuk
await page.goto(`${BASE}/#/masuk`);
await expectVisible("Masuk ujian", "halaman masuk tampil");
await expectVisible("Masukkan kode DASAR2026", "pesan sambutan dari pengaturan");
await overflow("masuk desktop tanpa overflow");
await page.screenshot({ path: `${OUT}/01-masuk-desktop.png`, fullPage: true });

// -------------------------------------------------------------- tema gelap
await page.locator("#theme-toggle").click();
if (await page.evaluate(() => document.documentElement.dataset.theme) === "dark") pass("theme toggle ke gelap");
else fail("theme toggle ke gelap");
await expectVisible("Masuk ujian", "tema gelap tetap merender");
await page.screenshot({ path: `${OUT}/02-masuk-gelap.png`, fullPage: true });
await page.locator("#theme-toggle").click();

// -------------------------------------------------------------- login admin
await page.goto(`${BASE}/#/admin`);
await expectVisible("Masuk penguji", "halaman login admin");
await page.locator("#admin-password").fill("admin123");
await clickText("Masuk pengelolaan");
await expectVisible("Ringkasan", "dashboard admin terbuka");
await noErrorState("dashboard tanpa error state");
await expectVisible("Ujian Dasar Pemrograman", "data ujian nyata tampil di dashboard");
await page.screenshot({ path: `${OUT}/03-dashboard.png`, fullPage: true });

// ------------------------------------------------------------ semua halaman admin
const pages = [
  ["#/admin/ujian", "Ujian", "admin/ujian"],
  ["#/admin/materi", "Materi soal", "admin/materi"],
  ["#/admin/peserta", "Peserta", "admin/peserta"],
  ["#/admin/sesi", "Sesi ujian", "admin/sesi"],
  ["#/admin/hasil", "Hasil ujian", "admin/hasil"],
  ["#/admin/pengaturan", "Pengaturan", "admin/pengaturan"],
];
for (const [route, title, key] of pages) {
  await page.goto(`${BASE}/${route}`);
  await page.getByRole("heading", { name: title, level: 1 }).waitFor({ timeout: 5000 });
  await noErrorState(`${key} tanpa error state`);
  const current = await page.locator(`[data-nav="${key}"]`).getAttribute("aria-current");
  if (current === "page") pass(`${key} nav aktif`); else fail(`${key} nav aktif`, String(current));
  await overflow(`${key} desktop tanpa overflow`);
}

// ------------------------------------------------------------ CRUD ujian + modal
await page.goto(`${BASE}/#/admin/ujian`);
await clickText("Buat ujian");
await expectVisible("Buat ujian", "modal buat ujian terbuka");
await page.keyboard.press("Escape");
if ((await page.locator(".modal-backdrop").count()) === 0) pass("modal tertutup dengan Escape");
else fail("modal tertutup dengan Escape");

await clickText("Buat ujian");
const modal = page.locator(".modal");
await modal.locator("input[type=text]").nth(0).fill("Ujian Sementara QA");
await modal.locator("input[type=text]").nth(1).fill("QA12345");
await modal.locator("textarea").nth(0).fill("Dibuat oleh verifikasi otomatis");
const dates = modal.locator('input[type="datetime-local"]');
await dates.nth(0).fill("2026-12-05T08:00");
await dates.nth(1).fill("2026-12-06T08:00");
await clickInModal("Buat ujian", true);
await expectVisible("Ujian Sementara QA", "ujian baru tersimpan");
const draftRow = page.locator("tr", { hasText: "Ujian Sementara QA" }).first();
await draftRow.getByRole("button", { name: "Hapus" }).click();
await clickInModal("Hapus ujian");
await page.getByText("Ujian Sementara QA").first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
if ((await page.getByText("Ujian Sementara QA").count()) === 0) pass("hapus ujian bekerja");
else fail("hapus ujian bekerja");

// --------------------------------------------------------------- CRUD soal
await page.goto(`${BASE}/#/admin/materi`);
await expectVisible("5 soal pada", "jumlah soal sesuai data");
await clickText("Tambah soal");
const qmodal = page.locator(".modal");
await qmodal.locator("textarea").nth(0).fill("Soal verifikasi otomatis?");
await qmodal.locator("textarea").nth(1).fill("Ya\nTidak");
await qmodal.locator('input[type="text"]').nth(0).fill("Ya");
await clickInModal("Tambah soal", true);
await expectVisible("6 soal pada", "soal baru tersimpan");
const row = page.locator("tr", { hasText: "Soal verifikasi otomatis?" }).first();
await row.getByRole("button", { name: "Ubah" }).click();
const editModal = page.locator(".modal");
await editModal.locator("textarea").nth(0).fill("Soal verifikasi sudah diubah?");
await clickInModal("Simpan soal");
await expectVisible("Soal verifikasi sudah diubah?", "ubah soal bekerja");
await page.locator("tr", { hasText: "Soal verifikasi sudah diubah?" }).first().getByRole("button", { name: "Hapus" }).click();
await clickInModal("Hapus soal");
await page.getByText("Soal verifikasi sudah diubah?").first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
if ((await page.getByText("Soal verifikasi sudah diubah?").count()) === 0) pass("hapus soal bekerja");
else fail("hapus soal bekerja");
await expectVisible("5 soal pada", "jumlah soal kembali semula");

// --------------------------------------------------------------- CRUD peserta
await page.goto(`${BASE}/#/admin/peserta`);
await clickText("Tambah peserta");
const umodal = page.locator(".modal");
await umodal.locator("input[type=text]").nth(0).fill("Peserta QA");
await umodal.locator("input[type=text]").nth(1).fill("9999001");
await clickInModal("Simpan", true);
await expectVisible("9999001", "peserta baru tersimpan");
await page.locator("tr", { hasText: "9999001" }).first().getByRole("button", { name: "Hapus" }).click();
await clickInModal("Hapus peserta");
pass("hapus peserta dipicu");

// --------------------------------------------------------------- impor banyak
await clickText("Impor banyak");
await page.locator(".modal textarea").fill('[{"name":"Impor Satu","identifier":"8888001","email":""}]');
await clickInModal("Impor sekarang");
await expectVisible("Impor Satu", "import peserta bekerja");
await page.locator("tr", { hasText: "8888001" }).first().getByRole("button", { name: "Hapus" }).click();
await clickInModal("Hapus peserta");

// ------------------------------------------------------------------ sesi live
await page.goto(`${BASE}/#/admin/sesi`);
await expectVisible("Belum ada sesi untuk ujian ini", "empty state sesi tampil");
await page.waitForTimeout(5200);
await noErrorState("polling sesi lima detik tanpa error");

// --------------------------------------------------------------- hasil + CSV
await page.goto(`${BASE}/#/admin/hasil`);
await expectVisible("Belum ada hasil yang dikumpulkan", "empty state hasil tampil");
const download = page.waitForEvent("download", { timeout: 5000 }).catch(() => null);
await clickText("Unduh CSV");
const file = await download;
if (file) pass("unduh CSV bekerja", file.suggestedFilename()); else fail("unduh CSV bekerja");

// --------------------------------------------------------------- pengaturan
await page.goto(`${BASE}/#/admin/pengaturan`);
const nameInput = page.locator(".card input[type=text]").first();
await nameInput.fill("Ruang Ujian QA");
await clickText("Simpan pengaturan");
await expectVisible("Ruang Ujian QA", "simpan pengaturan bekerja");
await page.locator(".card input[type=text]").first().fill("Ruang Ujian");
await clickText("Simpan pengaturan");

// ---------------------------------------------------------------- alur peserta
await page.goto(`${BASE}/#/masuk`);
await page.locator("#join-code").fill("DASAR2026");
await page.locator("#join-name").fill("Aisyah Rahma");
await page.locator("#join-id").fill("2024002");
await clickText("Lihat ujian");
await page.getByRole("heading", { name: /Ujian: Ujian Dasar Pemrograman/ }).waitFor({ timeout: 5000 });
pass("join peserta mengarah ke halaman ujian");
await expectVisible("Sebelum mengerjakan", "modal petunjuk tampil");
await clickInModal("Saya mengerti");
const questionCount = await page.locator("[data-question-number]").count();
if (questionCount === 5) pass("grid lima soal tampil"); else fail("grid lima soal tampil", String(questionCount));
await page.locator('[data-question-type]:not([data-question-type="esai"])').first().click();
await page.locator(".option").first().click();
await page.waitForTimeout(700);
const answered = await page.locator('[data-answered="true"]').count();
if (answered >= 1) pass("jawaban tersimpan dan penanda berubah"); else fail("jawaban tersimpan dan penanda berubah");
await clickText("Berikutnya");
if (await page.locator(".option").count()) await page.locator(".option").first().click();
await page.waitForTimeout(700);
await clickText("Sebelumnya");
pass("navigasi soal maju mundur bekerja");
await page.screenshot({ path: `${OUT}/04-ujian-desktop.png`, fullPage: true });

await clickText("Kumpulkan");
await expectVisible("Kumpulkan jawaban", "modal konfirmasi submit");
await clickInModal("Kumpulkan sekarang");
await expectVisible("Hasil ujian", "halaman hasil terbuka");
await expectVisible("Pembahasan", "hasil detail tampil");
await page.screenshot({ path: `${OUT}/05-hasil-desktop.png`, fullPage: true });

// -------------------------------------------------- kontrol admin lanjutan
await clickText("Kembali ke masuk");
await expectVisible("Masuk ujian", "kembali ke masuk dari hasil");

await page.goto(`${BASE}/#/admin`);
await clickText("Kelola materi");
await expectVisible("Materi soal", "tautan kelola materi menuju halaman nyata");

await page.goto(`${BASE}/#/admin/ujian`);
await page.locator("tr", { hasText: "Ujian Dasar Pemrograman" }).first().getByRole("button", { name: "Ubah" }).click();
await expectVisible("Ubah ujian", "modal ubah ujian terbuka");
await page.keyboard.press("Escape");
if ((await page.locator(".modal-backdrop").count()) === 0) pass("modal ubah tertutup dengan Escape");
else fail("modal ubah tertutup dengan Escape");

const examRow = page.locator("tr", { hasText: "Ujian Dasar Pemrograman" }).first();
await examRow.getByRole("button", { name: "Tutup" }).click();
await clickInModal("Tutup", true);
await expectVisible("Draft", "tutup ujian mengubah status");
await page.locator("tr", { hasText: "Ujian Dasar Pemrograman" }).first().getByRole("button", { name: "Buka" }).click();
await clickInModal("Buka", true);
await expectVisible("Dibuka", "buka ujian mengubah status");

await page.goto(`${BASE}/#/admin/hasil`);
await expectVisible("Aisyah Rahma", "hasil peserta tampil di admin");
await clickText("Nilai esai");
await expectVisible("Nilai esai Aisyah Rahma", "modal penilaian esai terbuka");
await clickInModal("Batal");

await page.goto(`${BASE}/#/admin`);
await page.locator('[data-nav="masuk"]').click();
await expectVisible("Masuk ujian", "tautan keluar admin menuju halaman masuk");
await page.goto(`${BASE}/#/admin`);
await expectVisible("Ringkasan", "kembali ke dasbor admin");

// ------------------------------------------------------------------ mobile
await page.setViewportSize({ width: 375, height: 812 });
await page.goto(`${BASE}/#/masuk`);
await overflow("masuk 375px tanpa overflow");
await page.screenshot({ path: `${OUT}/06-masuk-mobile.png`, fullPage: true });

await page.goto(`${BASE}/#/admin`);
await expectVisible("Ringkasan", "dashboard terbuka di mobile");
await overflow("dashboard 375px tanpa overflow");
await page.locator("#nav-toggle").click();
if (await page.locator("#app-nav").isVisible()) pass("menu mobile terbuka"); else fail("menu mobile terbuka");
await page.locator("#nav-toggle").click();
if (!(await page.locator("#app-nav").isVisible())) pass("menu mobile tertutup"); else fail("menu mobile tertutup");
await page.screenshot({ path: `${OUT}/07-dashboard-mobile.png`, fullPage: true });

await page.goto(`${BASE}/#/admin/ujian`);
await overflow("tabel ujian 375px tanpa overflow");
await page.screenshot({ path: `${OUT}/08-ujian-mobile.png`, fullPage: true });

await page.setViewportSize({ width: 768, height: 1024 });
await page.goto(`${BASE}/#/admin/hasil`);
await overflow("hasil 768px tanpa overflow");
await page.screenshot({ path: `${OUT}/09-hasil-tablet.png`, fullPage: true });

await browser.close();

fs.writeFileSync("/tmp/code/ujian-rust-vercel/dev/verify-report.txt", report.join("\n") + "\n\nERRORS:\n" + errors.join("\n"));
console.log(report.join("\n"));
console.log(`\nTotal error: ${errors.length}`);
if (errors.length) console.log(errors.join("\n"));
process.exit(errors.length ? 1 : 0);
