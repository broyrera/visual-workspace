---
name: vw-c4-container
description: Buat atau tinjau diagram arsitektur C4 Level 2 (L2, Container Diagram) di Visual Workspace untuk satu sistem software beserta aplikasi dan penyimpanan datanya.
---

# C4 Level 2 · Container

Tentukan satu sistem dan tulis namanya pada batas sistem. Telusuri titik masuk aplikasi, konfigurasi runtime, koneksi penyimpanan dan klien eksternal. Pisahkan kondisi berjalan dan usulan bila keduanya diminta.

- Tempatkan orang dan sistem eksternal yang berinteraksi langsung di luar batas sistem. Di dalamnya, buat satu kartu per aplikasi atau penyimpanan data yang berbeda tanggung jawabnya. Gabungkan replika identik. Sebuah proses worker yang berjalan terpisah bisa menjadi container meski dikemas bersama API.
- Gunakan frame luar untuk seluruh tampilan, lalu `kind: "container"` untuk batas sistem di dalamnya. Pakai persegi untuk aplikasi dan silinder untuk penyimpanan. Beri setiap kartu nama, jenis C4, teknologi yang diketahui dan satu tanggung jawab.
- Tarik panah dari pemanggil ke tujuan. Cantumkan tindakan, data dan protokol yang terbukti. Bedakan permintaan sinkron dari publikasi event. Simpan detail host dan jumlah replika untuk diagram deployment.

Uji satu perjalanan pengguna melalui semua batas yang relevan. Misalnya Pembeli → Web → Order API → Orders DB, dengan cabang Order API → Payment Gateway eksternal. Pastikan tiap akses data punya pemilik dan semua integrasi eksternal punya pemanggil yang jelas. Sebutkan container yang paling berguna untuk diperbesar di L3.

[Acuan C4 Container](https://c4model.com/diagrams/container)

## Penggunaan di Visual Workspace

Ikuti bahasa dan format yang diminta pengguna. Untuk diskusi saja atau tanpa akses MCP, berikan rancangan yang bisa ditinjau dalam teks atau Mermaid dan nyatakan asumsi. Ubah board hanya saat diminta.

1. Temukan target lewat `list_workspaces` dan `list_documents` bila perlu. Jika ambigu, klarifikasi sebelum menulis. Baca `get_document`, `get_canvas_capabilities` dan `get_canvas_context` dengan geometri untuk area terkait.
2. Gunakan frame berjudul untuk diagram baru, ID stabil dan relasi berlabel. Objek semantik memakai `kind: "semantic"`, `semanticType`, `schemaVersion` dan `data` sesuai skema aktif. Pertahankan konten lain. Untuk revisi, ubah hanya bagian terkait.
3. Susun patch `visual-workspace-patch` v2 dengan `documentId`, `baseFingerprint` dari fingerprint terbaru dan `operations`. Kirim `preview_canvas_patch` lalu `apply_canvas_patch` dengan patch, documentId, expectedRevision berupa string revisi server dan clientMutationId yang sama. Periksa dampak preview dan minta izin untuk penghapusan yang belum disetujui. Bila respons hilang, ulangi sekali dengan argumen identik. Saat konflik, baca ulang dan tinjau patch baru dengan ID mutasi baru.
4. Jalankan `check_canvas` dan `get_canvas_render` untuk documentId tersebut dengan scope `selection` dan entityIds berisi ID frame atau scope `board`. Periksa label, arah panah, tumpang tindih dan teks terpotong. Laporkan revisi yang tersimpan serta batas verifikasi.
