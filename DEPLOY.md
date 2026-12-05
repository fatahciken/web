# Deploy ke Vercel

## 1. Siapkan penyimpanan

1. Di dashboard Vercel, buat project baru dari repository ini.
2. Tambahkan integrasi **Vercel KV** (atau siapkan database Upstash Redis REST).
3. Vercel akan menyuntikkan `KV_REST_API_URL` dan `KV_REST_API_TOKEN` otomatis. Kalau memakai Upstash langsung, set `UPSTASH_REDIS_REST_URL` dan `UPSTASH_REDIS_REST_TOKEN`.

## 2. Environment variable

Di **Settings > Environment Variables**, isi:

| Nama | Contoh | Wajib |
|---|---|---|
| `ADMIN_PASSWORD` | kata sandi panjang dan unik | ya |
| `JWT_SECRET` | string acak minimal 32 karakter | ya |
| `KV_REST_API_URL` | dari Vercel KV | ya |
| `KV_REST_API_TOKEN` | dari Vercel KV | ya |
| `EXAM_BIND_IP` | `1` atau `0` | tidak |

Jangan commit `.env`. File `.env.example` hanya contoh.

## 3. Deploy

```bash
npm i -g vercel
vercel login
vercel --prod
```

Atau push ke GitHub yang sudah terhubung ke Vercel. Runtime Rust terdeteksi dari `Cargo.toml`, dan setiap file di `api/` menjadi function sesuai entri `[[bin]]`.

## 4. Cek setelah deploy

1. Buka `https://<domain>/api/health`. Harus mengembalikan `{"ok":true,...}`.
2. Buka `https://<domain>/#/admin`, masuk dengan `ADMIN_PASSWORD`.
3. Buat ujian, ubah status menjadi dibuka, tambahkan soal.
4. Buka `https://<domain>/#/masuk` di jendela lain, masukkan kode ujian dan identitas.
5. Kerjakan dan kumpulkan. Cek hasil muncul dan CSV dapat diunduh.

## 5. Pengamanan awal yang harus dilakukan

- Ganti `ADMIN_PASSWORD` dan `JWT_SECRET` sebelum dipakai publik.
- Simpan kode ujian hanya untuk peserta yang berhak. Kode dapat diganti kapan saja lewat halaman Ujian.
- Aktifkan `EXAM_BIND_IP=1` jika peserta berada di jaringan yang stabil. Jangan aktifkan jika mereka sering berpindah jaringan, karena token akan ditolak.
- Atur batas pelanggaran di halaman Pengaturan. Nilai terlalu rendah dapat mengakhiri ujian karena jaringan yang tidak stabil.
- Mode hasil `tertutup` cocok untuk ujian yang perlu dinilai dulu. Publikasikan hasil dari halaman Ujian setelah penilaian selesai.

## 6. Batasan runtime

- Vercel Functions memiliki batas durasi eksekusi. Semua handler di sini singkat karena state disimpan di Redis.
- Redis REST dipanggil setiap request. Ini aman untuk skala kelas, bukan untuk ribuan peserta yang submit dalam satu detik tanpa antrean.
- Polling monitor sesi memakai lima detik. Untuk skala besar, ganti dengan server push.
