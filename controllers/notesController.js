// backend/controllers/notesController.js
const { pool } = require('../config/database');

async function listNotes(req, res) {
  try {
    const [rows] = await pool.execute(
      `SELECT n.id, n.judul, n.isi_teks, n.created_at, n.updated_at, d.title AS document_title
       FROM catatan n LEFT JOIN documents d ON n.document_id = d.id
       WHERE n.user_id = ? ORDER BY n.updated_at DESC`,
      [req.user.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal mengambil catatan.' });
  }
}

async function createNote(req, res) {
  const { judul, isi_teks, document_id } = req.body;
  if (!judul?.trim() || !isi_teks?.trim())
    return res.status(400).json({ success: false, message: 'Judul dan isi catatan wajib diisi.' });
  try {
    const [rows] = await pool.execute(
      'INSERT INTO catatan (user_id, document_id, judul, isi_teks) VALUES (?, ?, ?, ?) RETURNING id',
      [req.user.id, document_id || null, judul.trim(), isi_teks.trim()]
    );
    res.status(201).json({ success: true, message: 'Catatan berhasil dibuat.', noteId: rows[0].id });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal membuat catatan.' });
  }
}

async function updateNote(req, res) {
  const { judul, isi_teks } = req.body;
  if (!judul?.trim() || !isi_teks?.trim())
    return res.status(400).json({ success: false, message: 'Judul dan isi catatan wajib diisi.' });
  try {
    const [rows] = await pool.execute(
      'UPDATE catatan SET judul = ?, isi_teks = ? WHERE id = ? AND user_id = ? RETURNING id',
      [judul.trim(), isi_teks.trim(), req.params.id, req.user.id]
    );
    if (!rows.length)
      return res.status(404).json({ success: false, message: 'Catatan tidak ditemukan.' });
    res.json({ success: true, message: 'Catatan berhasil diperbarui.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal memperbarui catatan.' });
  }
}

async function deleteNote(req, res) {
  try {
    const [rows] = await pool.execute(
      'DELETE FROM catatan WHERE id = ? AND user_id = ? RETURNING id',
      [req.params.id, req.user.id]
    );
    if (!rows.length)
      return res.status(404).json({ success: false, message: 'Catatan tidak ditemukan.' });
    res.json({ success: true, message: 'Catatan berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal menghapus catatan.' });
  }
}

module.exports = { listNotes, createNote, updateNote, deleteNote };
