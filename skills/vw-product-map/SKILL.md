---
name: vw-product-map
description: Petakan dan bahas produk software di Visual Workspace melalui epic, feature, user story, task, acceptance criteria, dependensi dan pilihan MVP.
---

# Peta Produk Software

Mulai dari pengguna, masalah, hasil yang diharapkan dan bukti keberhasilan. Jika diminta berdiskusi, bandingkan opsi berdasarkan nilai, risiko dan biaya dengan asumsi yang eksplisit. Ajukan pertanyaan yang paling memengaruhi cakupan. Bedakan keputusan, usulan dan pertanyaan terbuka.

Petakan satu irisan yang memberi hasil bagi pengguna. Pakai objek semantik yang dapat diedit.

| Tipe | Isi yang menentukan cakupan |
|---|---|
| `epic` | `title`, `objective`, `scope`, `successCriteria` untuk hasil produk |
| `feature` | `title`, `expectedValue`, `scope`, `requirements` untuk kemampuan produk |
| `user-story` | `title`, `persona`, `action`, `benefit`, `acceptanceCriteria` untuk perilaku yang bisa diuji |
| `task` | `title`, `checklist` untuk pekerjaan implementasi dan verifikasi |

Gunakan relasi `contains` dari epic ke feature, feature ke story dan story ke task. Tampilkan tiap feature sebagai kelompok visual. Hubungkan pekerjaan bersama sekali dengan relasi dependensi dari pihak yang membutuhkan ke prasyarat. Jaga agar dependensi tidak membentuk siklus. Setiap butir checklist maupun kriteria memakai `id`, `content`, `completed`. Pertahankan status lama dan jangan mengarang estimasi, penanggung jawab atau prioritas.

Contoh irisan “Kurangi pesanan ganda” → “Checkout aman” → “Sebagai pembeli saya bisa mengulang pembayaran tanpa tagihan ganda” → “Uji pengiriman ulang”. Kriteria yang dapat diuji ialah dua permintaan identik menghasilkan satu pesanan. Sertakan kasus gagal yang relevan. Akhiri dengan batas MVP, pekerjaan yang bisa ditunda beserta alasannya, dan keputusan berikutnya.

## Penggunaan di Visual Workspace

Ikuti bahasa dan format yang diminta pengguna. Untuk diskusi saja atau tanpa akses MCP, berikan rancangan yang bisa ditinjau dalam teks atau Mermaid dan nyatakan asumsi. Ubah board hanya saat diminta.

1. Temukan target lewat `list_workspaces` dan `list_documents` bila perlu. Jika ambigu, klarifikasi sebelum menulis. Baca `get_document`, `get_canvas_capabilities` dan `get_canvas_context` dengan geometri untuk area terkait.
2. Gunakan frame berjudul untuk diagram baru, ID stabil dan relasi berlabel. Objek semantik memakai `kind: "semantic"`, `semanticType`, `schemaVersion` dan `data` sesuai skema aktif. Pertahankan konten lain. Untuk revisi, ubah hanya bagian terkait.
3. Susun patch `visual-workspace-patch` v2 dengan `documentId`, `baseFingerprint` dari fingerprint terbaru dan `operations`. Kirim `preview_canvas_patch` lalu `apply_canvas_patch` dengan patch, documentId, expectedRevision berupa string revisi server dan clientMutationId yang sama. Periksa dampak preview dan minta izin untuk penghapusan yang belum disetujui. Bila respons hilang, ulangi sekali dengan argumen identik. Saat konflik, baca ulang dan tinjau patch baru dengan ID mutasi baru.
4. Jalankan `check_canvas` dan `get_canvas_render` untuk documentId tersebut dengan scope `selection` dan entityIds berisi ID frame atau scope `board`. Periksa label, arah panah, tumpang tindih dan teks terpotong. Laporkan revisi yang tersimpan serta batas verifikasi.
