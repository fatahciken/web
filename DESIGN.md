# DESIGN.md

Arah visual untuk aplikasi ujian ini. File ini adalah direction, bukan aturan agen.

## Identity

Nama kerja: **Ruang Ujian**. Ini adalah wordmark teks, bukan logo final. Tidak ada aset logo, avatar, ilustrasi, atau foto yang dibuat. Kalau pemilik produk punya identitas sendiri, ganti wordmark dan palet di sini, bukan di komponen.

Karakter: ruang ujian yang tenang dan tertata, bukan dashboard "tech" yang bising. Terasa seperti kertas ujian yang dicetak rapi: ada aturan, ada waktu, ada ruang untuk berpikir.

## Dial

`ENERGY 1 / RHYTHM 2 / MOTION 1`

- ENERGY 1: aplikasi ujian harus tenang. Tidak ada efek yang menarik perhatian dari soal.
- RHYTHM 2: sebagian besar tampilan konsisten (daftar, tabel, form), dengan satu atau dua break yang memang dibutuhkan, yaitu layar ujian dan hasil.
- MOTION 1: transisi singkat untuk perubahan state saja. Tidak ada scroll reveal, float, atau parallax.

## Warna

| Peran | Hex | Alasan |
|---|---|---|
| Kertas (base light) | `#F7F4EE` | Hangat, mengurangi silau saat baca soal lama. Bukan putih steril. |
| Permukaan | `#FFFFFF` | Kontras terhadap kertas supaya kartu soal terbaca sebagai lembar tersendiri. |
| Tinta (teks utama) | `#1B2430` | Biru-tinta gelap, bukan hitam murni, lebih enak untuk blok teks panjang. |
| Tinta sekunder | `#4A5563` | Hierarki sekunder. Sudah diuji 6.90:1 di atas kertas. |
| Aksen (terakota) | `#C2410C` | Satu-satunya aksen. Dipakai untuk timer, state aktif, dan tombol utama. 4.72:1 di atas kertas. |
| Status benar | `#23683F` | Hijau hanya untuk hasil benar. Status bukan dekorasi. 6.12:1. |

Dark mode mengikuti pasangan yang sama: kertas `#121820`, permukaan `#1B232D`, teks `#F2EDE4`, sekunder `#AEBAC8`, aksen `#F08A5D`. Semua pasangan sudah dihitung dengan `antislop-human/contrast-check.py` dan lolos AA untuk teks normal.

Aturan pemakaian aksen: maksimal di tiga tempat per layar, yaitu timer, item aktif, dan satu tombol primer. Kalau aksen muncul di semua tempat, dia berhenti jadi penanda.

## Tipografi

- Judul dan angka besar: `Georgia, 'Iowan Old Style', 'Times New Roman', serif`. Dipilih karena serif menghadirkan kesan cetakan akademik dan berbeda dari default UI generik. Tracking sedikit negatif supaya tidak terasa seperti koran.
- Teks UI dan soal: `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`. Dipilih untuk keterbacaan di layar dan ketersediaan tanpa request eksternal.
- Timer dan nominal: `ui-monospace, SFMono-Regular, Menlo, monospace` dengan `font-variant-numeric: tabular-nums`. Ini fungsi, bukan estetika terminal: digit tidak boleh bergeser saat hitung mundur.

Tidak ada font dari CDN. Aplikasi tetap identik saat offline atau di jaringan lambat.

## Bentuk dan ruang

- Radius: `2px` untuk input dan tombol, `4px` untuk kartu, `999px` hanya untuk chip status yang memang berisi status. Radius bukan dekorasi umum.
- Garis: `1px solid` berwarna tinta 18% untuk pemisah. Garis ganda tipis di bawah judul halaman adalah motif identitas, diambil dari header kertas ujian.
- Shadow: hanya pada modal dan menu.nav yang benar-benar melayang di atas konten. Kartu dan tabel tidak punya shadow.
- Spacing scale: `4, 8, 12, 16, 24, 32, 48, 64`. Dua level terakhir dipakai untuk memisahkan bagian, bukan untuk mengisi halaman.
- Tanpa grid background, tanpa glassmorphism, tanpa glow, tanpa emoji, tanpa panah dekoratif di tombol.

## Layout

- Admin: sidebar kiri berisi seluruh tujuan yang benar-benar ada (Ringkasan, Materi, Ujian, Peserta, Sesi, Hasil, Pengaturan), konten di kanan. Di layar sempit sidebar berubah menjadi panel yang dibuka dengan tombol bertulis "Menu", bukan hamburger tanpa label.
- Siswa: satu kolom. Header kompak berisi nama ujian dan timer, grid navigasi nomor soal, kartu soal tunggal, footer aksi.
- Breakpoint mengikuti konten, bukan daftar perangkat: `640px` saat kartu mulai terlalu sempit, `900px` saat sidebar tidak lagi muat, `1180px` saat tabel boleh menampilkan semua kolom. Di bawah 640px tabel berubah menjadi baris kartu, bukan horizontal scroll.
- Tap target minimal 44x44px dengan jarak antar target.

## Motion

Hanya `transition` 120-180ms untuk hover, fokus, dan buka-tutup panel. `prefers-reduced-motion: reduce` mematikan semuanya. Tidak ada animasi lebih dari 5 detik.

## Status dan keadaan

Setiap tampilan data punya tiga keadaan yang benar-benar dibuat: kosong, memuat, dan gagal. Teks status selalu menyertakan kata, bukan hanya warna. Fokus keyboard memakai outline 2px berwarna aksen dengan offset 2px.

## Alasan keputusan utama (R-31)

| Keputusan | Alasan satu baris |
|---|---|
| Kertas hangat, bukan putih | Mengurangi silau saat membaca soal dalam waktu lama. |
| Serif di judul | Memberi karakter cetakan akademik yang tidak dimiliki dashboard generik. |
| Satu aksen terakota | Timer dan state aktif perlu menonjol, sisanya tidak boleh. |
| Timer monospace | Digit tabular mencegah pergeseran saat hitung mundur. |
| Tanpa ilustrasi | Produk ini bekerja dengan teks soal; ilustrasi tidak menyampaikan informasi. |
| Sidebar dengan label teks | Setiap tujuan harus jelas tanpa mengandalkan ikon yang ditebak. |
| Tiga breakpoint | Konten berhenti bekerja di tiga lebar yang berbeda, bukan karena daftar perangkat. |
