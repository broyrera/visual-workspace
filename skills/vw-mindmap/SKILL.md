---
name: vw-mindmap
description: Buat dan rapikan mindmap terstruktur atau peta pikiran hierarkis di Visual Workspace dari catatan, topik belajar, brainstorming atau diskusi.
---

# Mindmap Terstruktur

Tentukan pertanyaan pusat. Kelompokkan catatan berdasarkan satu prinsip per tingkat, misalnya tujuan → strategi → tindakan. Pakai istilah pengguna, satukan sinonim yang benar-benar sama, dan simpan perbedaan pendapat sebagai alternatif.

- Gunakan `kind: "mindmap"` untuk akar dan seluruh cabang. Buat koneksi `hierarchy` dari induk ke anak. Setiap anak memiliki satu induk struktural. `parentId` mengatur keanggotaan frame. Urutkan saudara dari umum ke khusus atau menurut prioritas yang disepakati.
- Tulis satu gagasan pada tiap simpul. Letakkan alasan singkat dalam `body` dan sumber tambahan dalam `notes`. Jika satu ide relevan di dua cabang, pilih satu induk dan tambahkan `relation` berlabel pada cabang lain.
- Tata dari kiri ke kanan, beri ruang untuk membuka cabang, dan batasi tata ulang pada subtree yang diedit. Pertahankan posisi manual dan status lipatan lain.

Misalnya “Peluncuran” memiliki cabang “Kesiapan teknis” dan “Komunikasi”. “Tanggal rilis” muncul sekali dan dapat dihubungkan ke “Pengumuman” dengan label “menentukan jadwal”. Periksa siklus, simpul yatim, dan apakah melipat satu cabang hanya menyembunyikan turunannya. Ringkas bagian yang perlu diperdalam.

## Penggunaan di Visual Workspace

Ikuti bahasa dan format yang diminta pengguna. Untuk diskusi saja atau tanpa akses MCP, berikan rancangan yang bisa ditinjau dalam teks atau Mermaid dan nyatakan asumsi. Ubah board hanya saat diminta.

1. Temukan target lewat `list_workspaces` dan `list_documents` bila perlu. Jika ambigu, klarifikasi sebelum menulis. Baca `get_document`, `get_canvas_capabilities` dan `get_canvas_context` dengan geometri untuk area terkait.
2. Gunakan frame berjudul untuk diagram baru, ID stabil dan relasi berlabel. Objek semantik memakai `kind: "semantic"`, `semanticType`, `schemaVersion` dan `data` sesuai skema aktif. Pertahankan konten lain. Untuk revisi, ubah hanya bagian terkait.
3. Susun patch `visual-workspace-patch` v2 dengan `documentId`, `baseFingerprint` dari fingerprint terbaru dan `operations`. Kirim `preview_canvas_patch` lalu `apply_canvas_patch` dengan patch, documentId, expectedRevision berupa string revisi server dan clientMutationId yang sama. Periksa dampak preview dan minta izin untuk penghapusan yang belum disetujui. Bila respons hilang, ulangi sekali dengan argumen identik. Saat konflik, baca ulang dan tinjau patch baru dengan ID mutasi baru.
4. Jalankan `check_canvas` dan `get_canvas_render` untuk documentId tersebut dengan scope `selection` dan entityIds berisi ID frame atau scope `board`. Periksa label, arah panah, tumpang tindih dan teks terpotong. Laporkan revisi yang tersimpan serta batas verifikasi.
