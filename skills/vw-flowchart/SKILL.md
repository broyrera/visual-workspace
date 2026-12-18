---
name: vw-flowchart
description: Buat atau audit flowchart, diagram alur proses, alur keputusan dan penanganan kegagalan di Visual Workspace berdasarkan skenario atau logika program.
---

# Flowchart

Tetapkan pemicu, aktor dan hasil akhir yang dapat dibedakan. Susun jalur sukses terlebih dahulu, lalu tambahkan cabang yang didukung aturan, termasuk pembatalan, kegagalan dan timeout jika relevan.

1. Gunakan `shape` dengan `rounded-rectangle` untuk awal dan akhir, `rectangle` untuk tindakan berawalan kata kerja, serta `diamond` untuk pertanyaan yang bisa diputuskan. Hubungkan dengan `relation` berarah dan beri setiap cabang label kondisi. Pisahkan lane per aktor jika serah terima penting.
2. Pertahankan satu arah baca utama. Bawa cabang gagal ke samping dan jalur pengulangan lewat tepi luar. Gabungkan cabang hanya bila prasyarat langkah berikutnya sama. Bedakan eksekusi paralel dari pilihan eksklusif.
3. Telusuri satu contoh input per hasil. Pastikan semua simpul dapat dicapai, kondisi saling eksklusif dan lengkap untuk keputusan tunggal, dan loop memiliki kondisi keluar atau alasan menunggu yang jelas. Tandai kebijakan yang belum ditentukan.

Misalnya setelah “Pembayaran diterima?” jalur Ya menuju “Terbitkan bukti bayar”. Jalur Tidak menuju “Boleh mencoba lagi?” lalu kembali ke pembayaran atau berakhir dengan status gagal. Pisahkan status belum diketahui agar pemeriksaan status mendahului percobaan ulang.

## Penggunaan di Visual Workspace

Ikuti bahasa dan format yang diminta pengguna. Untuk diskusi saja atau tanpa akses MCP, berikan rancangan yang bisa ditinjau dalam teks atau Mermaid dan nyatakan asumsi. Ubah board hanya saat diminta.

1. Temukan target lewat `list_workspaces` dan `list_documents` bila perlu. Jika ambigu, klarifikasi sebelum menulis. Baca `get_document`, `get_canvas_capabilities` dan `get_canvas_context` dengan geometri untuk area terkait.
2. Gunakan frame berjudul untuk diagram baru, ID stabil dan relasi berlabel. Objek semantik memakai `kind: "semantic"`, `semanticType`, `schemaVersion` dan `data` sesuai skema aktif. Pertahankan konten lain. Untuk revisi, ubah hanya bagian terkait.
3. Susun patch `visual-workspace-patch` v2 dengan `documentId`, `baseFingerprint` dari fingerprint terbaru dan `operations`. Kirim `preview_canvas_patch` lalu `apply_canvas_patch` dengan patch, documentId, expectedRevision berupa string revisi server dan clientMutationId yang sama. Periksa dampak preview dan minta izin untuk penghapusan yang belum disetujui. Bila respons hilang, ulangi sekali dengan argumen identik. Saat konflik, baca ulang dan tinjau patch baru dengan ID mutasi baru.
4. Jalankan `check_canvas` dan `get_canvas_render` untuk documentId tersebut dengan scope `selection` dan entityIds berisi ID frame atau scope `board`. Periksa label, arah panah, tumpang tindih dan teks terpotong. Laporkan revisi yang tersimpan serta batas verifikasi.
