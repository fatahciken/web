# Rancangan Penuh: Ruang Ujian

Dokumen ini menjelaskan seluruh sistem sebelum kode: alasan teknis, batasan, model data, alur, dan keputusan proteksi. Implementasi mengikuti dokumen ini.

## 1. Keputusan inti

| Area | Pilihan | Alasan |
|---|---|---|
| Backend | Rust serverless, `vercel_runtime` v2 | Runtime Rust resmi Vercel, jalan di Fluid compute, tidak perlu server sendiri. |
| Endpoint | Satu file per route di `api/` | Vercel otomatis membuat function per file. Isolasi blasting radius antar fitur. |
| Frontend | HTML + CSS + JS murni, dilayani sebagai static | Tanpa step build, tanpa dependency front-end, tidak ada yang bisa gagal saat deploy. |
| Database | Upstash Redis / Vercel KV lewat REST HTTPS | Serverless tidak punya disk persisten. REST bekerja tanpa driver TCP dan tanpa koneksi stateful. |
| Auth | Token HMAC-SHA256 stateless | Tidak perlu sesi server untuk admin, aman lintas invocation, mudah diverifikasi di semua route. |
| Proteksi | Server sebagai otoritas waktu, skor, dan locking | Apa pun yang ada di browser bisa dimanipulasi, jadi tidak ada keputusan penting yang dipercayakan ke client. |

## 2. Kenapa tidak menyimpan di memori

Setiap invocation Vercel adalah proses baru. Data di memori hilang dan dua peserta bisa melihat data berbeda. Karena itu semua state harus di Redis. Untuk pengembangan lokal, `dev/server.mjs` memakai file JSON sebagai pengganti Redis dengan kontrak endpoint yang sama. Ini hanya alat verifikasi, bukan mode produksi.

## 3. Model data (Redis key)

| Key | Tipe | Isi |
|---|---|---|
| `u:<id>` | string JSON | Peserta: id, nama, identifier, email, status, created_at |
| `idx:users` | set | Semua id peserta |
| `q:<id>` | string JSON | Soal: ujian_id, teks, tipe, opsi, jawaban, pembahasan, urutan, kategori, poin |
| `idx:questions` | set | Semua id soal |
| `e:<id>` | string JSON | Ujian: nama, kode, deskripsi, mulai, selesai, durasi, jumlah soal, acak soal/opsi, skor lulus, status, mode hasil |
| `idx:exams` | set | Semua id ujian |
| `s:<id>` | string JSON | Sesi: peserta, ujian, token hash, mulai, deadline, jawaban, log pelanggaran, submit_at, skor |
| `idx:sessions` | set | Semua id sesi |
| `a:<token>` | string JSON | Admin session token metadata (untuk audit) |
| `cfg:main` | string JSON | Pengaturan global: nama aplikasi, pesan svg, threshold pelanggaran, dll |
| `rl:<ip>:<route>:<minute>` | string angka | Counter rate limit dengan TTL |

Semua penulisan soal dan ujian memakai transaksi logika sederhana: baca, ubah, tulis, lalu perbarui index. Untuk konkurensi rendah (ujian kelas) ini cukup. Untuk konkurensi tinggi, ganti dengan Redis JSON + WATCH/MULTI.

## 4. Role dan autentikasi

### Admin

- Login memakai `ADMIN_PASSWORD` dari environment variable. Tidak ada password hardcode.
- Password dibandingkan dengan `ConstantTimeEq` supaya tidak bocor lewat timing.
- Respons berupa token dengan format `base64url(payload).base64url(hmac)`. Payload berisi `sub`, `role`, `iat`, `exp`, `ver`.
- Kunci HMAC dari `JWT_SECRET`. Rotasi secret memaksa semua token lamaInvalid.
- TTL default 8 jam. `ver` mencegah token lama tetap valid setelah perubahan format.
- Setiap route admin memanggil `require_admin`: verifikasi tanda tangan, `exp`, dan `role`.

### Peserta

- Peserta tidak punya password. Mereka masuk dengan kode ujian + identitas (nama dan nomor induk).
- Kode ujian dibuat admin, bisa diganti, dan bisa dinonaktifkan.
- Sesi peserta dibuat di server dengan token random 32 byte. Token disimpan sebagai SHA-256 di server dan dikirim sekali ke browser.
- Token sesi dibatasi pada `user agent hash` + IP (opsional lewat `EXAM_BIND_IP`). Kalau berubah, sesi ditolak.
- Rate limit: 10 join per IP per menit, 60 request jawaban per sesi per menit.

## 5. Alur ujian

1. Admin membuat soal, lalu membuat ujian, lalu publish.
2. Peserta membuka halaman masuk, memasukkan kode ujian dan identitas.
3. Server memeriksa: ujian aktif, waktu sekarang di dalam jendela, kode benar, peserta belum punya sesi selesai untuk ujian itu.
4. Server membuat sesi dengan `start_at` dan `deadline = now + durasi`. Urutan soal dan urutan opsi diacak di server memakai seed sesi, lalu disimpan.
5. Browser menerima soal tanpa kunci jawaban, tanpa pembahasan, tanpa skor.
6. Browser menjalankan timer dari `deadline` server, bukan dari `setInterval` lokal yang bisa dimanipulasi.
7. Jawaban dikirim ke server tiap perubahan (debounce). Server menulis ke sesi.
8. Peristiwa anti-cheat dikirim sebagai event: `blur`, `visibilitychange`, `fullscreenchange`, `contextmenu`, `copy`, `paste`, `cut`, kombinasi devtools. Server mencatat waktu dan jenis, bukan mempercayai client untuk menghukum.
9. Saat waktu habis, server menolak semua jawaban baru. Submit terakhir terjadi otomatis di client, tetapi server tetap memakai `deadline`-nya sendiri.
10. Submit mengunci sesi. Skor dihitung di server dari jawaban yang tersimpan. Submit kedua ditolak.
11. Hasil ditampilkan sesuai pengaturan ujian: langsung, setelah ditutup admin, atau hanya skor tanpa pembahasan.

## 6. Proteksi yang benar-benar bekerja

| Ancaman | Penanganan | Batasan jujur |
|---|---|---|
| Buka tab lain saat ujian | Event blur/visibility dicatat, peringatan tampil, threshold bisa mengakhiri sesi | Tidak bisa mendeteksi aplikasi di perangkat lain di luar browser |
| Salin soal | `copy`, `cut`, `paste`, `contextmenu` dicegah dan dicatat | Tidak bisa mencegah foto layar dengan kamera |
| Ubah waktu client | Deadline dan konkresi jawaban ada di server | Timer yang ditampilkan bisa saja dimanipulasi visual, tetapi tidak menambah waktu |
| Lihat jawaban lewat devtools | Respons soal tidak mengandung kunci; kunci hanya di server | Peserta tetap bisa membaca DOM soal yang memang harus tampil |
| Kirim jawaban after time | Server menolak berdasarkan `deadline` | Tergantung sinkronisasi jam server, bukan jam client |
| Submit dua kali | `submit_at` menjadi lock, route menolak sesi yang sudah selesai | Tidak ada |
| Login sebagai admin | HMAC + expiry + constant-time compare + rate limit | Kata sandi lemah tetap tanggung jawab operator |
| Serangan XSS | Semua teks dirender dengan `textContent`, bukan `innerHTML`, baik di client maupun saat escape di server | Tidak ada |
| CSRF | Token dikirim di header `Authorization`, bukan cookie; same-origin | Tidak ada |
| Injeksi Redis | Semua id dihasilkan server, tidak ada user input yang dipakai sebagai key mentah | Tidak ada |

Tidak ada klaim "anti-cheat 100%". Tabel di atas sengaja menyebut batasan supaya tidak menyesatkan.

## 7. Kontrak API

Semua respons JSON. Error berupa `{ "ok": false, "error": "kode", "message": "teks untuk manusia" }`. Semua sukses berupa `{ "ok": true, "data": ... }`.

| Method | Path | Role | Fungsi |
|---|---|---|---|
| GET | `/api/health` | publik | Cek hidup dan versi |
| POST | `/api/auth` body `{action:"admin_login", password}` | publik | Token admin |
| POST | `/api/auth` body `{action:"join", code, name, identifier}` | publik | Buat sesi peserta |
| POST | `/api/auth` body `{action:"logout"}` | peserta | Tandai sesi selesai sukarela |
| GET | `/api/exams` | admin/publik | Daftar ujian |
| GET | `/api/exams?id=...` | admin/publik | Detail ujian |
| POST | `/api/exams` | admin | Buat ujian |
| PUT | `/api/exams` | admin | Ubah ujian |
| DELETE | `/api/exams?id=...` | admin | Hapus ujian |
| POST | `/api/exams` body `{action:"publish", id, publish}` | admin | Publish/tutup |
| GET | `/api/questions?exam_id=...` | admin | Daftar soal |
| POST | `/api/questions` | admin | Buat soal |
| PUT | `/api/questions` | admin | Ubah soal |
| DELETE | `/api/questions?id=...` | admin | Hapus soal |
| POST | `/api/questions` body `{action:"bulk", exam_id, items:[...]}` | admin | Import banyak soal |
| GET | `/api/users` | admin | Daftar peserta |
| POST | `/api/users` | admin | Tambah peserta |
| DELETE | `/api/users?id=...` | admin | Hapus peserta |
| POST | `/api/users` body `{action:"bulk", items:[...]}` | admin | Import peserta |
| GET | `/api/sessions?exam_id=...` | admin | Monitor sesi |
| GET | `/api/sessions?token=...` | peserta | Ambil soal sesi aktif |
| POST | `/api/sessions` body `{action:"answer", token, index, value}` | peserta | Simpan jawaban |
| POST | `/api/sessions` body `{action:"event", token, type}` | peserta | Catat pelanggaran |
| POST | `/api/sessions` body `{action:"heartbeat", token}` | peserta | Tanda masih aktif |
| POST | `/api/sessions` body `{action:"finish", token}` | peserta | Submit akhir |
| GET | `/api/results?exam_id=...` | admin | Daftar hasil |
| GET | `/api/results?token=...` | peserta | Hasil sendiri |
| GET | `/api/results?exam_id=...&csv=1` | admin | Export CSV |
| GET | `/api/settings` | admin/publik | Pengaturan |
| PUT | `/api/settings` | admin | Ubah pengaturan |

## 8. Frontend

Modul JS tanpa framework:

- `core.js`: API client, router hash, state global, toast, modal, escape HTML, format waktu.
- `auth.js`: halaman masuk admin dan peserta.
- `student.js`: instruksi, pengunci layar penuh, timer, grid nomor, kartu soal, log pelanggaran, submit, hasil.
- `admin.js`: shell sidebar dan tujuh halaman CRUD dengan state kosong/muat/gagal.
- `app.js`: bootstrap, deteksi peran dari token di `localStorage`, theme toggle.

Halaman: `#/masuk`, `#/ujian`, `#/hasil`, `#/admin`, `#/admin/materi`, `#/admin/ujian`, `#/admin/peserta`, `#/admin/sesi`, `#/admin/hasil`, `#/admin/pengaturan`.

Semua tautan di navigasi menuju halaman yang benar-benar ada. Tidak ada tombol tanpa aksi.

## 9. Pengujian

1. `cargo check` untuk seluruh binary Rust.
2. `node dev/server.mjs` menyalakan server lokal dengan kontrak API identik, lalu Playwright menjalankan klik-through: login admin, CRUD soal, buat ujian, publish, join peserta, jawab, pelanggaran, submit, lihat hasil, export CSV, theme toggle, semua breakpoint, empty/loading/error state.
3. Console error dikumpulkan dan harus nol.
4. Delivery Gate antislop dijalankan sebelum final.

## 10. deploy

- Push ke GitHub, import di Vercel.
- Set environment variable: `ADMIN_PASSWORD`, `JWT_SECRET`, `KV_REST_API_URL`, `KV_REST_API_TOKEN` (atau pasangan Upstash).
- `vercel.json` tidak perlu rewrite khusus karena `api/` sudah dipetakan Vercel. Frontend statis di `public/`.
- `vercel --prod` untuk deploy CLI.

## 11. Yang sengaja tidak dibuat

- Tidak ada registrasi publik. Peserta dibuat admin. Ini mengurangi permukaan serangan.
- Tidak ada pengiriman email. Tidak ada kredensial SMTP yang perlu dijaga.
- Tidak ada websocket. Polling 5 detik untuk monitor sesi sudah cukup untuk skala kelas dan tidak menambah infra.
- Tidak ada klaim metrik performa yang belum diukur.
