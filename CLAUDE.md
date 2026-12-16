# Zak Financial — panduan Claude Code

> Fail ini PUBLIC (repo public + dihidang oleh GitHub Pages). Jangan tulis amaun sebenar, nama bank/polisi, nombor akaun, emel, key rahsia, token, password atau lokasi fail rahsia di sini. Simpan dalam memori Claude device sendiri.

## Bahasa & gaya
- Balas dalam Bahasa Melayu Malaysia, santai. Panggil pengguna "Bro".
- Teks dalam app dan komen kod pun Bahasa Melayu. Ringkas dan terus.

## Projek
Sistem kewangan peribadi untuk seorang pengguna: https://zack240.github.io/zak-financial/

| Fail | Fungsi |
|---|---|
| `index.html` | Rangka: log masuk, navbar, ikon SVG, CSP |
| `app.js` | Semua logik app (satu IIFE, ~2,000 baris) |
| `styles.css` | Gaya, termasuk tema cerah/gelap |
| `payslip-parse.js` | Baca slip gaji PDF dalam browser (`window.ZF_SLIP`) |
| `config.js` | URL Supabase + publishable key (memang awam) |
| `sw.js` | Service worker untuk PWA, sengaja tiada cache |
| `vendor/` | supabase-js dan pdf.js, disimpan sendiri |
| `supabase/migrations/` | Skema DB, ikut urutan tarikh nama fail |
| `TASKS.md` | Log kerja bersama antara device |

Laman statik HTML/CSS/JS biasa. Tiada build step, framework, npm atau ujian automatik.

## Cara app.js berfungsi
- Cari bahagian guna pengepala `// ===== NAMA =====` (AUTH, DATA, RINGKASAN, REKOD, MATLAMAT, ITEM, WHAT IF, PINJAMAN, GAJI, CUKAI, TETAPAN).
- Semua data dimuat sekali oleh `loadAll()` ke dalam objek `S`. `render()` lukis semula tab semasa. Lepas simpan, panggil `reload()`.
- Semua query Supabase lalu `q(...)`, yang tunjuk toast dan throw bila ada ralat.
- Borang guna `dialog(html, onSubmit)`. Satu `<form>` dikongsi semua dialog, jadi guna `f.oninput = ...`, bukan `addEventListener`, supaya pendengar lama tak bocor.
- Tab baru: tambah butang dalam `#tabs` (`index.html`), entri dalam `NAV` (BM + English), dan fungsi dalam `render()`.
- Tetapan paparan disimpan per peranti (`localStorage`, awalan `zf-`, senarai dalam `PREF_KEYS`). Tetapan kewangan disimpan dalam jadual `settings`.

## Peraturan kod
- **Naikkan `?v=`** dalam `index.html` setiap kali `app.js`, `styles.css`, `config.js` atau `payslip-parse.js` berubah.
- **`esc()`** untuk semua teks pengguna/DB yang masuk ke `innerHTML`.
- **Amaun:** papar guna `amt()` (supaya "Sorok RM" berfungsi) atau `rm()`. Kira guna `num()` dan bundarkan dengan `round2()`.
- **CSP ketat:** tiada CDN, skrip inline atau `onclick="..."`. Library baru masuk `vendor/`. Jangan longgarkan CSP tanpa tanya Bro.
- **CSS:** saiz font dalam `rem` (ada tetapan saiz teks). Warna guna CSS var, dan semak tema cerah + gelap. Susun atur ikut lebar kad (auto-fit), bukan lebar skrin.
- Jangan tambah cache atau pengendali `fetch` dalam `sw.js`.

## Peraturan data (jangan langgar)
- **Sejarah tak boleh berubah.** `entries.amount = null` bermaksud ikut amaun item semasa. Sebelum tukar `items.amount`, bekukan amaun rekod lama dulu. Ikut corak dalam `itemDialog` atau guna `setItemAmounts()`.
- **Pulih backup** hanya tambah dan kemas kini, tak pernah padam.
- **Jadual baru** mesti ditambah dalam `S` (termasuk reset di `logout()`), `loadAll()`, `exportJson()` dan `RESTORE`. Kalau tertinggal, data tu tak masuk backup.
- Backup JSON tak mengandungi fail resit, cuma rekod tuntutannya.
- **Cukai:** had pelepasan ikut tahun taksiran dalam `RELIEFS`. Jangan ubah had tahun lama bila peraturan berubah; tambah tahun baru guna `reliefYear()`. Semak sumber rasmi LHDN, dan tanda jelas apa yang belum disahkan.

## Database & keselamatan
- Tambah fail migration baru, jangan ubah yang lama.
- Jadual baru mesti ikut corak penuh migration sedia ada (contoh: `20261202000000_tax_claims.sql`): trigger `touch` + `audit`, RLS, revoke, grant dan policy `owner_only`.
- Jalankan migration dulu, baru push kod yang bergantung padanya. `loadAll()` gagal sepenuhnya kalau satu jadual tiada.
- Jangan lemahkan 2FA, RLS atau log keluar automatik.
- Jangan commit data sebenar: backup JSON, CSV, slip gaji, resit, seed, atau screenshot yang ada amaun.

## Uji
- Semak sintaks: `node --check app.js`.
- Preview: `npx http-server`. App bersambung ke DB **sebenar**, jadi jangan simpan data ujian. Untuk semakan visual, guna salinan di luar repo dengan Supabase di-stub dan data rekaan.
- Perubahan susun atur: semak desktop dan telefon (pecahan di 760px) sebelum push.
- Claude tak boleh log masuk (perlu 2FA). Beritahu Bro apa yang perlu diuji sendiri.

## Deploy
- GitHub Pages, branch `main`. Push ke `main` = live.
- Semak status: `gh run list --repo zack240/zak-financial --limit 3`.
- Kalau versi lama masih keluar, minta Bro hard-refresh dulu.
- `.github/workflows/keep-supabase-alive.yml` elak projek Supabase free tier auto-pause. Jangan buang.

## Kerja merentas device (PC office, laptop MSI, laptop HP)
1. Mula: `git pull --ff-only origin main`, kemudian baca `TASKS.md`. Semak `git log` juga, sebab `TASKS.md` mungkin lapuk.
2. Tamat / tukar device: kemas kini `TASKS.md`, commit, push.
3. Laptop HP untuk kerja frontend/wording sahaja. Kerja DB, migration atau rahsia: berhenti dan cadang buat di PC office. Jangan minta rahsia ditampal dalam chat.
