// backend/controllers/documentController.js
const fs       = require('fs');
const path     = require('path');
const pdfParse = require('pdf-parse');
const { pool } = require('../config/database');

function splitIntoChunks(text, size = 600, overlap = 120) {
  const clean = text.replace(/\s+/g, ' ').trim();
  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    chunks.push(clean.slice(start, start + size).trim());
    start += size - overlap;
  }
  return chunks.filter(c => c.length > 80);
}

async function uploadDocument(req, res) {
  if (!req.file)
    return res.status(400).json({ success: false, message: 'File PDF wajib diunggah.' });

  const { title, period, year, quarter } = req.body;
  const MIN = parseInt(process.env.DOC_YEAR_MIN) || 2015;
  const MAX = parseInt(process.env.DOC_YEAR_MAX) || 2024;
  if (year && (parseInt(year) < MIN || parseInt(year) > MAX)) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({ success: false, message: `Tahun dokumen harus antara ${MIN}–${MAX}.` });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO documents (title, filename, original_name, file_size, period, year, quarter, uploaded_by, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'processing') RETURNING id`,
      [title || req.file.originalname, req.file.filename, req.file.originalname,
       req.file.size, period || null, year || null, quarter || null, req.user.id]
    );
    const docId = rows[0].id;
    processDocument(docId, req.file.path).catch(e => console.error(`Gagal proses dokumen ${docId}:`, e));
    res.status(201).json({ success: true, message: 'Dokumen sedang diproses.', documentId: docId });
  } catch (err) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    console.error('Upload error:', err);
    res.status(500).json({ success: false, message: 'Gagal mengunggah dokumen.' });
  }
}

async function processDocument(docId, filePath) {
  try {
    const buf     = fs.readFileSync(filePath);
    const pdfData = await pdfParse(buf);
    const chunks  = splitIntoChunks(pdfData.text);

    for (let i = 0; i < chunks.length; i++) {
      await pool.query(
        'INSERT INTO document_chunks (document_id, chunk_index, content) VALUES ($1, $2, $3)',
        [docId, i, chunks[i]]
      );
    }
    await pool.query(
      "UPDATE documents SET status='ready', chunk_count=$1 WHERE id=$2",
      [chunks.length, docId]
    );
    console.log(`✅ Dokumen ${docId} siap`);
  } catch (err) {
    await pool.query("UPDATE documents SET status='error' WHERE id=$1", [docId]);
    throw err;
  }
}

async function listDocuments(req, res) {
  try {
    const { year, quarter, archived, recent } = req.query;
    let sql = `SELECT d.*, u.name as uploader FROM documents d JOIN users u ON d.uploaded_by = u.id WHERE 1=1`;
    const params = [];
    let counter = 1;

    if (year)    { sql += ` AND d.year = $${counter++}`;    params.push(parseInt(year)); }
    if (quarter) { sql += ` AND d.quarter = $${counter++}`; params.push(parseInt(quarter)); }

    if (archived === 'true') sql += ` AND d.is_archived = 1`;
    else                     sql += ` AND d.is_archived = 0`;

    if (recent === 'true') {
      const recentYears = parseInt(process.env.RAG_RECENT_YEARS) || 2;
      const cutoff = (parseInt(process.env.DOC_YEAR_MAX) || new Date().getFullYear()) - recentYears + 1;
      sql += ` AND d.year >= $${counter++}`;
      params.push(cutoff);
    }

    sql += ` ORDER BY d.year DESC, d.quarter DESC, d.created_at DESC`;
    const { rows } = await pool.query(sql, params);
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Gagal mengambil daftar dokumen.' });
  }
}

async function getDocument(req, res) {
  try {
    const { rows } = await pool.query(
      'SELECT d.*, u.name as uploader FROM documents d JOIN users u ON d.uploaded_by = u.id WHERE d.id = $1',
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan.' });
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal mengambil dokumen.' });
  }
}

async function deleteDocument(req, res) {
  try {
    const { rows } = await pool.query('SELECT filename FROM documents WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan.' });

    const filePath = path.join(process.env.UPLOAD_PATH || './uploads', rows[0].filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    await pool.query('DELETE FROM documents WHERE id = $1', [req.params.id]);
    res.json({ success: true, message: 'Dokumen berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal menghapus dokumen.' });
  }
}

async function toggleArchive(req, res) {
  const { is_archived } = req.body;
  try {
    await pool.query('UPDATE documents SET is_archived = $1 WHERE id = $2', [is_archived ? 1 : 0, req.params.id]);
    res.json({ success: true, message: `Dokumen berhasil ${is_archived ? 'diarsipkan' : 'dipulihkan'}.` });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal mengubah status arsip.' });
  }
}

async function getAvailableYears(req, res) {
  try {
    const { rows } = await pool.query(
      "SELECT DISTINCT year FROM documents WHERE status='ready' AND year IS NOT NULL ORDER BY year DESC"
    );
    res.json({ success: true, data: rows.map(r => r.year) });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal mengambil data tahun.' });
  }
}

module.exports = { uploadDocument, listDocuments, getDocument, deleteDocument, toggleArchive, getAvailableYears };