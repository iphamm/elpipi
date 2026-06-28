// backend/controllers/chatController.js
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { pool }  = require('../config/database');

// Inisialisasi SDK Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

async function retrieveChunks(documentId, question, limit = 6) {
  const stopWords = new Set([
    'apa','bagaimana','berapa','kapan','dimana','siapa','yang','dan','di','ke',
    'dari','untuk','ini','itu','dengan','pada','adalah','dalam','atau','juga',
    'sudah','akan','bisa','dapat','ada','tidak','lebih','sangat','oleh','serta'
  ]);
  const keywords = question.toLowerCase().split(/\s+/).filter(w => w.length > 3 && !stopWords.has(w));

  if (!keywords.length) {
    const [rows] = await pool.execute(
      'SELECT content FROM document_chunks WHERE document_id = ? ORDER BY chunk_index LIMIT ?',
      [documentId, limit]
    );
    return rows.map(r => r.content);
  }

  const conditions = keywords.map(() => 'content ILIKE ?').join(' OR ');
  const params     = [...keywords.map(k => `%${k}%`), documentId, limit];
  const [rows]     = await pool.execute(
    `SELECT content FROM document_chunks WHERE (${conditions}) AND document_id = ? ORDER BY chunk_index LIMIT ?`,
    params
  );
  return rows.map(r => r.content);
}

async function createSession(req, res) {
  const { documentId } = req.body;
  if (!documentId) return res.status(400).json({ success: false, message: 'documentId wajib diisi.' });
  try {
    const [docs] = await pool.execute(
      "SELECT id, title FROM documents WHERE id = ? AND status = 'ready'", [documentId]
    );
    if (!docs.length)
      return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan atau belum siap.' });

    const [rows] = await pool.execute(
      'INSERT INTO chat_sessions (user_id, document_id, title) VALUES (?, ?, ?) RETURNING id',
      [req.user.id, documentId, `Sesi — ${docs[0].title}`]
    );
    res.status(201).json({ success: true, sessionId: rows[0].id, documentTitle: docs[0].title });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Gagal membuat sesi.' });
  }
}

async function listSessions(req, res) {
  try {
    const [rows] = await pool.execute(
      `SELECT s.id, s.title, s.created_at, s.updated_at,
              d.title AS document_title, d.period, d.year, d.quarter
       FROM chat_sessions s JOIN documents d ON s.document_id = d.id
       WHERE s.user_id = ? ORDER BY s.updated_at DESC`,
      [req.user.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal mengambil sesi.' });
  }
}

async function getMessages(req, res) {
  try {
    const [rows] = await pool.execute(
      'SELECT id, role, content, created_at FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC',
      [req.params.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal mengambil pesan.' });
  }
}

async function sendMessage(req, res) {
  const { message } = req.body;
  if (!message?.trim()) return res.status(400).json({ success: false, message: 'Pesan tidak boleh kosong.' });

  try {
    const [sessions] = await pool.execute(
      `SELECT s.*, d.title AS doc_title, d.year, d.quarter, d.period
       FROM chat_sessions s JOIN documents d ON s.document_id = d.id
       WHERE s.id = ? AND s.user_id = ?`,
      [req.params.id, req.user.id]
    );
    if (!sessions.length)
      return res.status(404).json({ success: false, message: 'Sesi tidak ditemukan.' });
    const session = sessions[0];

    // Simpan pesan user ke database (tetap pakai role 'user')
    await pool.execute(
      'INSERT INTO chat_messages (session_id, role, content) VALUES (?, ?, ?)',
      [req.params.id, 'user', message]
    );

    // Update judul sesi jika ini pesan pertama
    const [cnt] = await pool.execute(
      'SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?', [req.params.id]
    );
    if (parseInt(cnt[0].n) === 1) {
      const judul = message.length > 70 ? message.slice(0, 70) + '...' : message;
      await pool.execute('UPDATE chat_sessions SET title = ? WHERE id = ?', [judul, req.params.id]);
    }

    // Ambil konteks (RAG)
    const chunks  = await retrieveChunks(session.document_id, message);
    const context = chunks.length ? chunks.join('\n\n---\n\n') : 'Tidak ditemukan konteks yang relevan.';

    // Ambil riwayat chat (10 pesan terakhir) untuk Gemini
    const [history] = await pool.execute(
      'SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at DESC LIMIT 11',
      [req.params.id]
    );
    
    // Format pesan untuk Gemini (role harus 'user' atau 'model', bukan 'assistant')
    const histMessages = history.reverse().slice(0, -1).map(m => ({ 
      role: m.role === 'assistant' ? 'model' : 'user', 
      parts: [{ text: m.content }] 
    }));

    const periodInfo = session.period
      ? `Periode: ${session.period}`
      : session.year ? `Tahun ${session.year}${session.quarter ? `, Triwulan ${session.quarter}` : ''}` : '';

    const systemPrompt = `Kamu adalah asisten analisis ekonomi profesional yang bertugas membantu pengguna memahami Laporan Perekonomian Provinsi (LPP) Riau yang diterbitkan oleh Kantor Perwakilan Bank Indonesia (KPwBI) Riau.

Dokumen yang sedang dianalisis: "${session.doc_title}" ${periodInfo ? `(${periodInfo})` : ''}

KONTEKS DARI DOKUMEN:
${context}

ATURAN PENTING:
- Jawab HANYA berdasarkan konteks dokumen di atas. Jangan mengarang fakta.
- Jika informasi tidak ada dalam konteks, katakan dengan jujur bahwa informasi tersebut tidak tersedia dalam dokumen yang diunggah.
- Gunakan Bahasa Indonesia yang jelas, profesional, dan mudah dipahami.
- Jika ada angka, persentase, atau data statistik, sebutkan dengan tepat.
- Jawab secara terstruktur untuk pertanyaan yang kompleks.`;

    // Inisialisasi Model Gemini 2.5 Flash dengan System Instruction
    const aiModel = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      systemInstruction: systemPrompt
    });

    // Masukkan pesan terbaru ke dalam susunan pesan
    histMessages.push({ role: 'user', parts: [{ text: message }] });

    // Panggil API Gemini
    const aiResponse = await aiModel.generateContent({
      contents: histMessages,
      generationConfig: { maxOutputTokens: 1500 }
    });

    const reply = aiResponse.response.text();
    // Gemini API menyediakan metrik token di usageMetadata
    const tokensUsed = aiResponse.response.usageMetadata?.totalTokenCount || 0;

    // Simpan balasan AI ke database (tetap simpan sebagai 'assistant' agar tidak merusak frontend)
    await pool.execute(
      'INSERT INTO chat_messages (session_id, role, content, tokens_used) VALUES (?, ?, ?, ?)',
      [req.params.id, 'assistant', reply, tokensUsed]
    );
    await pool.execute('UPDATE chat_sessions SET updated_at = NOW() WHERE id = ?', [req.params.id]);

    res.json({ success: true, message: reply, tokensUsed });
  } catch (err) {
    console.error('Chat error:', err);
    if (err.message && err.message.includes('API key'))
      return res.status(500).json({ success: false, message: 'GEMINI_API_KEY tidak valid.' });
    res.status(500).json({ success: false, message: 'Gagal mendapatkan respons AI.' });
  }
}

async function deleteSession(req, res) {
  try {
    await pool.execute(
      'DELETE FROM chat_sessions WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]
    );
    res.json({ success: true, message: 'Sesi berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal menghapus sesi.' });
  }
}

module.exports = { createSession, listSessions, getMessages, sendMessage, deleteSession };