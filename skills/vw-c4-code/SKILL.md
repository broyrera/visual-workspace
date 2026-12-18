---
name: vw-c4-code
description: Buat atau tinjau C4 Level 4 (L4, Code Diagram) di Visual Workspace untuk kelas, interface, fungsi, tipe dan dependensi implementasi satu komponen.
---

# C4 Level 4 · Code

Nyatakan komponen induk dan pertanyaan implementasi yang ingin dijawab. Pilih satu jalur penting, misalnya bagaimana repository menyimpan pesanan secara atomik.

- Temukan definisi simbol, implementasi, pemanggil dan tes yang membuktikan perilaku. Gunakan nama persis dari sumber. Cantumkan path relatif dan simbol dalam catatan. Tanpa kode sumber, beri label “rancangan” pada simbol usulan dan jangan mengarang lokasi file.
- Untuk OOP tampilkan interface, kelas, metode publik dan tipe relevan. Untuk kode prosedural atau fungsional gunakan fungsi, struktur data dan modul. Tampilkan parameter, hasil dan error yang berpengaruh pada kontrak. Gunakan kartu berisi signature singkat atau objek semantik `code` sesuai skema aktif.
- Bedakan relasi statis seperti implementasi, komposisi dan dependensi dari pemanggilan runtime lewat label dan legenda. Letakkan kontrak eksternal di tepi batas komponen. Hindari menggambar semua import.

Contoh rancangan Go dapat menampilkan `SQLStore` → `OrderStore` berlabel “memenuhi interface” dan `SQLStore.Save` → `Tx.Exec` berlabel “menulis item”. Verifikasi method set dan lokasi commit atau rollback sebelum menyatakan jaminan transaksi. Sampaikan bukti serta batas penelusuran.

[Acuan C4 Code](https://c4model.com/diagrams/code)

## Penggunaan di Visual Workspace

Ikuti bahasa dan format yang diminta pengguna. Untuk diskusi saja atau tanpa akses MCP, berikan rancangan yang bisa ditinjau dalam teks atau Mermaid dan nyatakan asumsi. Ubah board hanya saat diminta.

1. Temukan target lewat `list_workspaces` dan `list_documents` bila perlu. Jika ambigu, klarifikasi sebelum menulis. Baca `get_document`, `get_canvas_capabilities` dan `get_canvas_context` dengan geometri untuk area terkait.
2. Gunakan frame berjudul untuk diagram baru, ID stabil dan relasi berlabel. Objek semantik memakai `kind: "semantic"`, `semanticType`, `schemaVersion` dan `data` sesuai skema aktif. Pertahankan konten lain. Untuk revisi, ubah hanya bagian terkait.
3. Susun patch `visual-workspace-patch` v2 dengan `documentId`, `baseFingerprint` dari fingerprint terbaru dan `operations`. Kirim `preview_canvas_patch` lalu `apply_canvas_patch` dengan patch, documentId, expectedRevision berupa string revisi server dan clientMutationId yang sama. Periksa dampak preview dan minta izin untuk penghapusan yang belum disetujui. Bila respons hilang, ulangi sekali dengan argumen identik. Saat konflik, baca ulang dan tinjau patch baru dengan ID mutasi baru.
4. Jalankan `check_canvas` dan `get_canvas_render` untuk documentId tersebut dengan scope `selection` dan entityIds berisi ID frame atau scope `board`. Periksa label, arah panah, tumpang tindih dan teks terpotong. Laporkan revisi yang tersimpan serta batas verifikasi.
