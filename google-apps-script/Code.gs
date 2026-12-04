/**
 * Google Apps Script backend untuk Funding System (salinan referensi).
 * Tempel file ini di editor Apps Script yang terhubung ke spreadsheet,
 * lalu Deploy > Manage deployments > Edit > New version.
 *
 * Frontend (app-funding.js) menerima dua format kunci:
 *   master_fasilitas / penarikan / pelunasan / jadwal_angsuran   (format baru)
 *   dbMasterFasilitas / dbPenarikan / dbPelunasan / dbJadwalAngsuran (format lama)
 */

const CACHE_EXPIRATION = 600; // Cache bertahan 10 menit (600 detik)
const CACHE_KEYS = ["CACHE_FASILITAS", "CACHE_PENARIKAN", "CACHE_PELUNASAN", "CACHE_JADWAL"];

// ================= GET: loadAllData =================
function doGet(e) {
  const cache = CacheService.getScriptCache();
  const cached = cache.getAll(CACHE_KEYS); // satu panggilan untuk semua key

  if (CACHE_KEYS.every(k => cached[k])) {
    return jsonOutput({
      status: "success",
      source: "cache",
      master_fasilitas: JSON.parse(cached.CACHE_FASILITAS),
      penarikan: JSON.parse(cached.CACHE_PENARIKAN),
      pelunasan: JSON.parse(cached.CACHE_PELUNASAN),
      jadwal_angsuran: JSON.parse(cached.CACHE_JADWAL)
    });
  }

  // Cache kosong/kedaluwarsa -> baca dari Google Sheets
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dataFasilitas = sheetToObjects(ss.getSheetByName("master_fasilitas"));
  const dataPenarikan = sheetToObjects(ss.getSheetByName("Penarikan"));
  const dataPelunasan = sheetToObjects(ss.getSheetByName("Pelunasan"));
  const dataJadwal = sheetToObjects(ss.getSheetByName("jadwal_angsuran"));

  // Simpan per tabel; setiap key dibatasi 100KB oleh CacheService
  [
    ["CACHE_FASILITAS", dataFasilitas],
    ["CACHE_PENARIKAN", dataPenarikan],
    ["CACHE_PELUNASAN", dataPelunasan],
    ["CACHE_JADWAL", dataJadwal]
  ].forEach(([key, value]) => {
    try {
      cache.put(key, JSON.stringify(value), CACHE_EXPIRATION);
    } catch (err) {
      // Tabel > 100KB tidak di-cache; request berikutnya tetap membaca spreadsheet
      Logger.log("Cache skip " + key + ": " + err.message);
    }
  });

  return jsonOutput({
    status: "success",
    source: "spreadsheet",
    master_fasilitas: dataFasilitas,
    penarikan: dataPenarikan,
    pelunasan: dataPelunasan,
    jadwal_angsuran: dataJadwal
  });
}

// ================= POST: simpan / hapus data =================
// Contoh struktur. Jika Anda sudah punya doPost sendiri, cukup pastikan
// bersihkanCachePendanaan() dipanggil setelah setiap penulisan berhasil.
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const body = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (body.action === "update_full_sheet") {
      // Timpa seluruh isi sheet dengan dataFull (baris pertama = header)
      const sheet = ss.getSheetByName(body.sheetName);
      if (!sheet) throw new Error("Sheet tidak ditemukan: " + body.sheetName);
      const rows = body.dataFull || [];
      sheet.clearContents();
      if (rows.length) sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);

    } else if (body.action === "upload_excel") {
      // Tambah 1 baris penarikan + banyak baris jadwal angsuran
      const shPenarikan = ss.getSheetByName("Penarikan");
      const shJadwal = ss.getSheetByName("jadwal_angsuran");
      const rowPenarikan = body.dataPenarikan || [];
      const rowsJadwal = body.dataJadwal || [];
      if (rowPenarikan.length) {
        shPenarikan.getRange(shPenarikan.getLastRow() + 1, 1, 1, rowPenarikan.length).setValues([rowPenarikan]);
      }
      if (rowsJadwal.length) {
        shJadwal.getRange(shJadwal.getLastRow() + 1, 1, rowsJadwal.length, rowsJadwal[0].length).setValues(rowsJadwal);
      }

    } else {
      throw new Error("Action tidak dikenal: " + body.action);
    }

    SpreadsheetApp.flush();
    bersihkanCachePendanaan(); // WAJIB: agar GET berikutnya membaca data terbaru
    return jsonOutput({ status: "success" });

  } catch (err) {
    return jsonOutput({ status: "error", message: err.message });
  } finally {
    lock.releaseLock();
  }
}

// WAJIB DIPANGGIL setiap kali ada simpan/hapus data
function bersihkanCachePendanaan() {
  CacheService.getScriptCache().removeAll(CACHE_KEYS);
}

// ================= Helpers =================
function sheetToObjects(sheet) {
  if (!sheet) return [];
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];
  const headers = values[0].map(h => String(h).trim());
  return values.slice(1)
    .filter(row => row.some(cell => cell !== ""))
    .map(row => {
      const obj = {};
      headers.forEach((h, i) => { if (h) obj[h] = row[i]; });
      return obj;
    });
}

function jsonOutput(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
