# Delivery Gate: Ruang Ujian

Dijalankan sebelum penyerahan. Mode: `antislop active: during (session override)`. Arah visual ada di `DESIGN.md`, jadi R-37 terpenuhi dan hasil bukan draft tanpa arah. Dial: `ENERGY 1 / RHYTHM 2 / MOTION 1`.

Bukti otomatis: `dev/verify-report.txt` dan tangkapan layar di `dev/shots/`. Verifikasi dijalankan dengan Chromium pada 1440, 768, dan 375 piksel, dengan nol console error dan nol page error.

## Block 1: Hard Gate

| Rule | Status | Bukti |
|---|---|---|
| R-02 em dash | PASS | `grep -rn '—' public/ *.md` tidak menemukan satu pun |
| R-03 mobile | PASS | `scrollWidth <= innerWidth` pada 375 dan 768; sidebar tertutup saat awal, tombol "Menu" berlabel; tap target minimal 44px; tabel berubah jadi kartu di bawah 640px |
| R-17 angka | PASS | Angka di ringkasan berasal dari jumlah data di Redis/file lokal, bukan statika |
| R-18 testimoni | PASS | Tidak ada bagian testimoni |
| R-23 aset | PASS | Tidak ada logo, avatar, ilustrasi, atau foto dibuat. Wordmark "RU" adalah teks placeholder dan dijelaskan di DESIGN.md |
| R-24 navigasi | PASS | Tujuh tautan sidebar menuju tujuh rute yang benar-benar ada; diuji satu per satu |
| R-25 kontras | PASS | Diuji dengan `antislop-human/contrast-check.py`: 14.26, 6.90, 4.72, 5.18, 6.12, 15.30, 9.05, 7.22, 7.22, 15.65, 7.58 (semua lolos AA) |
| R-26 kontrol berfungsi | PASS | Lihat daftar klik-through di bawah; tidak ada tombol mati |
| R-27 tiga state | PASS | Empty: sesi, hasil, ujian tanpa soal. Loading: `state-loading` di semua halaman data. Error: `stateBox` dengan tombol coba lagi |
| R-28 FAQ | PASS | Tidak ada FAQ |
| R-32 keyboard | PASS | `:focus-visible` 2px, modal tertutup Escape dan menjebak Tab, skip link ada, tombol dan tautan native |
| R-33 patch CSS | PASS | Tidak ada skrip yang mengubah CSS/file sumber |
| R-34 tema | PASS | Theme toggle diuji terang dan gelap, halaman tetap terbaca di keduanya |
| R-35 dijalankan & diklik | PASS | `cargo check --all-targets` bersih; `node dev/verify.mjs` 0 error dengan 60+ butir PASS |
| R-36 klaim | PASS | Tidak ada klaim sertifikasi, performa, atau testimoni. Batasan pengawasan ditulis jujur di README |
| R-37 arah | PASS | `DESIGN.md` berisi identitas, palet, tipografi, dial, dan alasan |
| R-38 konten | PASS | Semua teks berasal dari produk atau data contoh yang jelas sebagai contoh |
| R-39 semantik & affordance | PASS | `html lang="id"`, satu h1, title unik, header/nav/main/footer, label terhubung lewat `for`/`id`, `aria-label` pada tombol ikon, `cursor:pointer`, hover/active/disabled, `prefers-reduced-motion` |
| R-40 performa | PASS | Tanpa img/video/iframe, tanpa skrip pihak ketiga di head, CSS dan JS lokal, tidak ada angka metrik yang dilaporkan |

## Block 2: Purpose-Gate

| Rule | Status | Alasan tertulis |
|---|---|---|
| R-01 warna | PASS | Satu aksen terakota untuk timer, item aktif, dan tombol primer; alasan di DESIGN.md |
| R-04 ikon | PASS | Tidak ada ikon dekoratif; glyph `◐`, `☰`, `RU` adalah kontrol/wordmark fungsional |
| R-06 tipografi | PASS | Serif untuk judul karena karakter cetakan akademik; monospace hanya untuk angka tabular |
| R-07 background | PASS | Tanpa grid atau pola; kertas polos dipilih untuk mengurangi silau |
| R-08 panah | PASS | Tidak ada panah dekoratif di tombol |
| R-09 badge | PASS | Chip hanya untuk status nyata (Dibuka, Lulus, Benar, Jenis soal) |
| R-10 glass | PASS | Tidak ada backdrop-filter |
| R-12 shadow | PASS | Shadow hanya pada modal dan panel mobile yang benar-benar melayang |
| R-13 glow | PASS | Tidak ada glow |
| R-14 kartu | PASS | Kartu ringkasan memakai nilai besar dan catatan, berbeda dari tabel dan soal; bukan copy-paste lima kartu identik |
| R-19 animasi | PASS | Hanya transisi 120-140ms dan garis loading, keduanya punya fungsi state |
| R-22 ilustrasi | PASS | Tidak ada ilustrasi |

Perbaikan bahasa pada baris R-06: alasannya adalah serif menghadirkan karakter cetakan akademik, bukan alasan generik.

## Block 3: Liveliness

| Item | Status | Bukti |
|---|---|---|
| ENERGY 1 | PASS | Tidak ada efek yang menarik perhatian dari soal |
| RHYTHM 2 | PASS | Halaman administrasi konsisten; halaman ujian dan hasil memakai komposisi berbeda sesuai kebutuhan konten |
| MOTION 1 | PASS | Hanya transisi state dan `prefers-reduced-motion` |
| Satu fokus per layar | PASS | Timer di ujian, nilai di hasil, tombol aksi utama di admin |
| Kontras hierarki | PASS | Serif besar untuk judul, UI sans untuk kontrol, aksen tunggal |
| Motif identitas | PASS | Garis ganda di bawah judul halaman dan modal, diambil dari header kertas ujian |

## Block 4: Craftsmanship & Quality Locks

| Item | Status | Bukti |
|---|---|---|
| C-1 intentionality | PASS | Setiap keputusan ada alasan satu baris di DESIGN.md |
| C-2 functional completeness | PASS | Semua tombol dan tautan diuji |
| C-3 content-driven | PASS | Tujuh halaman admin sesuai tujuh kebutuhan nyata; tidak ada hero/testimoni/FAQ template |
| C-4 resilience | PASS | Empty, loading, error, dua tema, tiga lebar layar, keyboard |
| C-5 evidence | PASS | Angka dari data nyata; tidak ada statistik rekaan |
| R-05 layout | PASS | Strukturisasi mengikuti alur kerja ujian, bukan template landing page |
| R-11 radius | PASS | 2px kontrol, 4px kartu, pill hanya untuk chip status |
| R-15 CTA | PASS | "Lihat ujian", "Buat ujian", "Kumpulkan", "Unduh CSV", sesuai aksi nyata |
| R-16 copy | PASS | Tidak ada buzzword AI |
| R-20 identitas | PASS | Palet kertas-tinta-terakota dan serif akademik |
| R-21 tema | PASS | Toggle dibuat dan kedua mode diuji |
| R-29 palet | PASS | Tiga warna inti + satu aksen + status fungsional, sesuai DESIGN.md |
| R-30 tidak meniru produk lain | PASS | Tidak meniru visual produk lain |
| R-31 alasan | PASS | Tabel alasan di DESIGN.md |
| R-35 klik-through | PASS | Daftar di bawah |

## Daftar klik-through (R-35)

1. Halaman masuk: judul dan pesan sambutan muncul, tanpa console error.
2. Theme toggle: berpindah ke gelap, konten tetap terbaca, kembali ke terang.
3. Login admin: kata sandi salah/benar, token tersimpan, dashboard terbuka.
4. Dashboard: angka ujian, soal, peserta, sesi, hasil tampil sesuai data.
5. Navigasi admin: tujuh rute dibuka satu per satu, `aria-current` tepat, tidak ada error state.
6. Modal buat ujian: terbuka, tutup dengan Escape, dibuka lagi, data diisi, ujian tersimpan.
7. Hapus ujian: konfirmasi, data hilang dari tabel.
8. Tambah soal: modal terbuka, data diisi, jumlah soal berubah 5 ke 6.
9. Ubah soal: perubahan teks tersimpan.
10. Hapus soal: jumlah kembali ke 5.
11. Tambah peserta: data tersimpan.
12. Impor banyak peserta: JSON diproses, hasil muncul.
13. Hapus peserta: konfirmasi dipicu.
14. Sesi: empty state tampil, polling lima detik tanpa error.
15. Hasil: empty state tampil, unduh CSV menghasilkan `hasil-ujian.csv`.
16. Pengaturan: nama aplikasi diubah, disimpan, dikembalikan.
17. Join peserta: kode DASAR2026 dan identitas 2024002, modal petunjuk tampil, halaman ujian terbuka.
18. Grid soal: lima tombol nomor, jawaban tersimpan, penanda hijau berubah.
19. Navigasi soal: Berikutnya dan Sebelumnya bekerja.
20. Submit: modal konfirmasi, halaman hasil terbuka, pembahasan tampil.
21. Kembali ke masuk dari hasil: sesi dibersihkan dan rute berubah.
22. Tautan Kelola materi: menuju rute yang ada.
23. Ubah ujian: modal terbuka, Escape menutup.
24. Tutup dan buka ujian: status berubah Draft lalu Dibuka.
25. Nilai esai: modal terbuka dengan nama peserta, Batal menutup.
26. Keluar admin: menuju halaman masuk, lalu masuk lagi ke dashboard.
27. Mobile 375px: tidak ada overflow, dashboard terbuka, menu terbuka dan tertutup.
28. Tabel admin 375px dan 768px: tidak ada overflow.

## Kesimpulan

Semua blok **PASS**. Tidak ada item yang dibawa ke user dalam kondisi FAIL.

Catatan jujur: tombol "Aktifkan layar penuh" tidak diklik dalam otomasi karena Chromium headless tidak menjamin izin fullscreen. Perilakunya diverifikasi lewat inspeksi kode: memanggil `requestFullscreen()` pada gesture klik, menangani kegagalan dengan toast, dan peristiwa `fullscreenchange` tercatat sebagai pelanggaran. Tidak ada klaim bahwa fullscreen berhasil di lingkungan pengujian.
