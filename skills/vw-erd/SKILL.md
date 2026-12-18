---
name: vw-erd
description: Buat dan bahas ERD atau diagram relasi entitas di Visual Workspace dari SQL, migrasi, ORM atau aturan bisnis, termasuk PK, FK dan kardinalitas.
---

# Entity Relationship Diagram

Bedakan model konseptual dari skema fisik. Untuk skema berjalan, urutkan migrasi termasuk rename dan drop, lalu cocokkan dengan DDL atau introspeksi yang tersedia. Laporkan perbedaan dengan ORM. Akhiran `_id` saja belum membuktikan FK.

- Buat satu objek `semanticType: "erd-table"` per tabel fisik. Isi `data.name`, schema bila diketahui, dan `columns` berisi id stabil, name, dataType, nullable serta flag primaryKey dan unique yang terbukti. Gunakan `columnIds` terurut untuk constraints dan indexes komposit. Pertahankan ID ketika nama berubah.
- Hubungkan FK anak ke kunci induk. Gunakan `sourceAnchor` dan `targetAnchor` berbentuk `{"mode":"port","portId":"<id kolom>"}` dan `semantics.databaseKind` bernilai `foreign-key`. Untuk FK majemuk beri setiap pasangan kolom nama constraint yang sama dan urutan pasangan. Periksa keunikan seluruh tuple.
- Dalam `semantics.cardinality`, sisi target menunjukkan jumlah induk per anak. FK tunggal wajib memberi `one`, nullable memberi `zero-or-one`. Sisi source biasanya `zero-or-many`, atau `zero-or-one` jika FK unik. Gunakan `one-or-many` hanya jika minimum satu memang dijamin. Tampilkan tabel penghubung aktual untuk M:N. Gunakan `conceptual` untuk asosiasi bisnis.

Contoh `orders.customer_id NOT NULL` yang mereferensikan `customers.id` tanpa UNIQUE memberi nol atau banyak pesanan per pelanggan dan satu pelanggan per pesanan. Periksa tipe, port, aturan hapus dan constraint yang belum terbukti. Letakkan tabel penghubung di antara kedua induk.

## Penggunaan di Visual Workspace

Ikuti bahasa dan format yang diminta pengguna. Untuk diskusi saja atau tanpa akses MCP, berikan rancangan yang bisa ditinjau dalam teks atau Mermaid dan nyatakan asumsi. Ubah board hanya saat diminta.

1. Temukan target lewat `list_workspaces` dan `list_documents` bila perlu. Jika ambigu, klarifikasi sebelum menulis. Baca `get_document`, `get_canvas_capabilities` dan `get_canvas_context` dengan geometri untuk area terkait.
2. Gunakan frame berjudul untuk diagram baru, ID stabil dan relasi berlabel. Objek semantik memakai `kind: "semantic"`, `semanticType`, `schemaVersion` dan `data` sesuai skema aktif. Pertahankan konten lain. Untuk revisi, ubah hanya bagian terkait.
3. Susun patch `visual-workspace-patch` v2 dengan `documentId`, `baseFingerprint` dari fingerprint terbaru dan `operations`. Kirim `preview_canvas_patch` lalu `apply_canvas_patch` dengan patch, documentId, expectedRevision berupa string revisi server dan clientMutationId yang sama. Periksa dampak preview dan minta izin untuk penghapusan yang belum disetujui. Bila respons hilang, ulangi sekali dengan argumen identik. Saat konflik, baca ulang dan tinjau patch baru dengan ID mutasi baru.
4. Jalankan `check_canvas` dan `get_canvas_render` untuk documentId tersebut dengan scope `selection` dan entityIds berisi ID frame atau scope `board`. Periksa label, arah panah, tumpang tindih dan teks terpotong. Laporkan revisi yang tersimpan serta batas verifikasi.
