---
name: vw-c4-component
description: Buat atau tinjau C4 Level 3 (L3, Component Diagram) di Visual Workspace saat pengguna ingin membedah tanggung jawab dan dependensi internal satu container.
---

# C4 Level 3 · Component

Pilih satu container. Cocokkan nama, tanggung jawab dan integrasi dengan L2 jika tersedia. Bila ada beberapa target yang sama masuk akal, klarifikasi target atau buat tampilan terpisah bila semua diminta.

1. Mulai dari endpoint, consumer atau job yang menjalankan skenario. Ikuti registrasi dependensi dan kontrak antarmodul hingga akses keluar. Gabungkan kelas dan fungsi yang menjalankan satu tanggung jawab di balik antarmuka yang sama.
2. Gambar batas container dalam frame diagram. Di dalamnya letakkan kartu komponen dengan nama, tanggung jawab, kontrak publik dan teknologi bila diketahui. Pertahankan pemanggil, database, dan layanan lain di luar batas sebagai konteks langsung.
3. Labeli relasi dengan verba spesifik dan kontrak, misalnya “memeriksa stok lewat InventoryPort”. Bedakan arah pemanggilan dari implementasi interface jika keduanya perlu ditampilkan.

Telusuri contoh Web → Checkout Handler → Order Service → Order Repository → Orders DB. Hanya tiga komponen di tengah berada di dalam Order API. Cocokkan setiap panah keluar dengan L2, laporkan selisih yang belum terbukti, dan pilih satu komponen untuk L4 bila relevan.

[Acuan C4 Component](https://c4model.com/diagrams/component)

## Penggunaan di Visual Workspace

Ikuti bahasa dan format yang diminta pengguna. Untuk diskusi saja atau tanpa akses MCP, berikan rancangan yang bisa ditinjau dalam teks atau Mermaid dan nyatakan asumsi. Ubah board hanya saat diminta.

1. Temukan target lewat `list_workspaces` dan `list_documents` bila perlu. Jika ambigu, klarifikasi sebelum menulis. Baca `get_document`, `get_canvas_capabilities` dan `get_canvas_context` dengan geometri untuk area terkait.
2. Gunakan frame berjudul untuk diagram baru, ID stabil dan relasi berlabel. Objek semantik memakai `kind: "semantic"`, `semanticType`, `schemaVersion` dan `data` sesuai skema aktif. Pertahankan konten lain. Untuk revisi, ubah hanya bagian terkait.
3. Susun patch `visual-workspace-patch` v2 dengan `documentId`, `baseFingerprint` dari fingerprint terbaru dan `operations`. Kirim `preview_canvas_patch` lalu `apply_canvas_patch` dengan patch, documentId, expectedRevision berupa string revisi server dan clientMutationId yang sama. Periksa dampak preview dan minta izin untuk penghapusan yang belum disetujui. Bila respons hilang, ulangi sekali dengan argumen identik. Saat konflik, baca ulang dan tinjau patch baru dengan ID mutasi baru.
4. Jalankan `check_canvas` dan `get_canvas_render` untuk documentId tersebut dengan scope `selection` dan entityIds berisi ID frame atau scope `board`. Periksa label, arah panah, tumpang tindih dan teks terpotong. Laporkan revisi yang tersimpan serta batas verifikasi.
