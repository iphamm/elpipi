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
    const { rows } = await pool.query(
      'SELECT content FROM document_chunks WHERE document_id = $1 ORDER BY chunk_index LIMIT $2',
      [documentId, limit]
    );
    return rows.map(r => r.content);
  }

  // PostgreSQL menggunakan $1, $2 dst.
  const conditions = keywords.map((_, i) => `content ILIKE $${i + 1}`).join(' OR ');
  const params = [...keywords.map(k => `%${k}%`), documentId, limit];
  const { rows } = await pool.query(
    `SELECT content FROM document_chunks WHERE (${conditions}) AND document_id = $${keywords.length + 1} ORDER BY chunk_index LIMIT $${keywords.length + 2}`,
    params
  );
  return rows.map(r => r.content);
}

async function createSession(req, res) {
  const { documentId } = req.body;
  if (!documentId) return res.status(400).json({ success: false, message: 'documentId wajib diisi.' });
  try {
    const { rows: docs } = await pool.query(
      "SELECT id, title FROM documents WHERE id = $1 AND status = 'ready'", [documentId]
    );
    if (!docs.length)
      return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan atau belum siap.' });

    const { rows } = await pool.query(
      'INSERT INTO chat_sessions (user_id, document_id, title) VALUES ($1, $2, $3) RETURNING id',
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
    const { rows } = await pool.query(
      `SELECT s.id, s.title, s.created_at, s.updated_at,
              d.title AS document_title, d.period, d.year, d.quarter
       FROM chat_sessions s JOIN documents d ON s.document_id = d.id
       WHERE s.user_id = $1 ORDER BY s.updated_at DESC`,
      [req.user.id]
    );
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal mengambil sesi.' });
  }
}

async function getMessages(req, res) {
  try {
    const { rows } = await pool.query(
      'SELECT id, role, content, created_at FROM chat_messages WHERE session_id = $1 ORDER BY created_at ASC',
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
    const { rows: sessions } = await pool.query(
      `SELECT s.*, d.title AS doc_title, d.year, d.quarter, d.period
       FROM chat_sessions s JOIN documents d ON s.document_id = d.id
       WHERE s.id = $1 AND s.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (!sessions.length)
      return res.status(404).json({ success: false, message: 'Sesi tidak ditemukan.' });
    const session = sessions[0];

    await pool.query(
      'INSERT INTO chat_messages (session_id, role, content) VALUES ($1, $2, $3)',
      [req.params.id, 'user', message]
    );

    const { rows: cnt } = await pool.query(
      'SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = $1', [req.params.id]
    );
    if (parseInt(cnt[0].n) === 1) {
      const judul = message.length > 70 ? message.slice(0, 70) + '...' : message;
      await pool.query('UPDATE chat_sessions SET title = $1 WHERE id = $2', [judul, req.params.id]);
    }

    const chunks  = await retrieveChunks(session.document_id, message);
    const context = chunks.length ? chunks.join('\n\n---\n\n') : 'Tidak ditemukan konteks yang relevan.';

    const { rows: history } = await pool.query(
      'SELECT role, content FROM chat_messages WHERE session_id = $1 ORDER BY created_at DESC LIMIT 11',
      [req.params.id]
    );
    
    const histMessages = history.reverse().slice(0, -1).map(m => ({ 
      role: m.role === 'assistant' ? 'model' : 'user', 
      parts: [{ text: m.content }] 
    }));

    const periodInfo = session.period
      ? `Periode: ${session.period}`
      : session.year ? `Tahun ${session.year}${session.quarter ? `, Triwulan ${session.quarter}` : ''}` : '';

    const systemPrompt = `Kamu adalah asisten analisis ekonomi profesional... [Isi System Prompt Anda]`;

    const aiModel = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      systemInstruction: systemPrompt
    });

    histMessages.push({ role: 'user', parts: [{ text: message }] });

    const aiResponse = await aiModel.generateContent({
      contents: histMessages,
      generationConfig: { maxOutputTokens: 1500 }
    });

    const reply = aiResponse.response.text();
    const tokensUsed = aiResponse.response.usageMetadata?.totalTokenCount || 0;

    await pool.query(
      'INSERT INTO chat_messages (session_id, role, content, tokens_used) VALUES ($1, $2, $3, $4)',
      [req.params.id, 'assistant', reply, tokensUsed]
    );
    await pool.query('UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1', [req.params.id]);

    res.json({ success: true, message: reply, tokensUsed });
  } catch (err) {
    console.error('Chat error:', err);
    res.status(500).json({ success: false, message: 'Gagal mendapatkan respons AI.' });
  }
}

async function deleteSession(req, res) {
  try {
    await pool.query(
      'DELETE FROM chat_sessions WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]
    );
    res.json({ success: true, message: 'Sesi berhasil dihapus.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Gagal menghapus sesi.' });
  }
}

module.exports = { createSession, listSessions, getMessages, sendMessage, deleteSession };