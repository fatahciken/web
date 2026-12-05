# Ruang Ujian

Aplikasi ujian online dengan backend Rust serverless di Vercel, frontend statis tanpa build step, dan penyimpanan di Vercel KV / Upstash Redis.

## Isi proyek

| Path | Fungsi |
|---|---|
| `ARCHITECTURE.md` | Rancangan penuh: model data, alur, proteksi, kontrak API |
| `DESIGN.md` | Arah visual, palet, dial, dan alasan tiap keputusan |
| `DEPLOY.md` | Langkah deploy ke Vercel dan pengamanan awal |
| `Cargo.toml` | Dependensi dan delapan binary Vercel Function |
| `src/lib.rs` | Logika bersama: KV, HMAC, rate limit, penilaian, proteksi sesi |
| `api/*.rs` | Handler untuk health, auth, exams, questions, users, sessions, results, settings |
| `public/` | Antarmuka peserta dan admin (HTML, CSS, JS murni) |
| `dev/server.mjs` | Server lokal untuk verifikasi UI dengan kontrak API yang sama |
| `dev/verify.mjs` | Skrip klik-through Playwright |

## Ringkasan fitur

**Peserta**

- Masuk dengan kode ujian, nama, dan nomor induk
- Petunjuk dan persetujuan sebelum mengerjakan
- Timer berdasarkan deadline server, bukan jam browser
- Navigasi nomor soal dengan penanda jawaban
- Jenis soal: pilihan tunggal, pilihan ganda, benar salah, esai
- Simpan jawaban otomatis, heartbeat, submit dengan konfirmasi
- Pengawasan: perpindahan tab, blur, keluar layar penuh, salin/tempel, klik kanan, alat pengembang
- Batas pelanggaran dari pengaturan; setelah tercapai sesi diakhiri otomatis
- Hasil sesuai mode ujian: skor saja, skor dan pembahasan, atau menunggu publikasi

**Admin**

- Login kata sandi dengan token HMAC berkedaluwarsa
- Ringkasan angka nyata dari data
- Kelola soal: tambah, ubah, hapus, impor banyak lewat JSON
- Kelola ujian: jadwal, durasi, kode akses, acak soal dan opsi, batas lulus, mode hasil, buka/tutup
- Kelola peserta: tambah, hapus, impor banyak
- Monitoring sesi berjalan dengan pembaruan lima detik
- Hasil: tabel, ekspor CSV, penilaian esai manual
- Pengaturan aplikasi dan batas pelanggaran
- Tema terang dan gelap yang keduanya berfungsi

## Jalankan lokal

```bash
# Server pengembangan dengan data contoh
node dev/server.mjs
# buka http://localhost:4173
```

Data contoh:

- Kata sandi admin: `admin123`
- Kode ujian: `DASAR2026`
- Nomor induk peserta: `2024001` atau `2024002`

Server lokal memakai file `dev/data.json`. Endpoint `/api/reset` hanya ada di server lokal untuk mengembalikan data contoh.

## Verifikasi

```bash
cargo check --all-targets
node dev/verify.mjs
```

`verify.mjs` membuka Chromium, mengklik setiap kontrol, memeriksa console error, dan mengecek overflow horizontal pada lebar 1440, 768, dan 375 piksel. Hasilnya ditulis ke `dev/verify-report.txt`.

## Catatan jujur

- Pengawasan browser mengurangi peluang menyontek, bukan menjamin tidak ada penyalinan lewat kamera atau perangkat lain.
- Semua keputusan waktu dan nilai dihitung server. Apa pun yang diubah di browser tidak menambah waktu atau mengubah skor.
- Produksi wajib memakai Redis. Server lokal memakai file JSON hanya untuk pengembangan.
- Tidak ada klaim metrik performa yang belum diukur.
