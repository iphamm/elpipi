// backend/server.js
require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const { testConnection } = require('./config/database');

const app  = express();
const PORT = process.env.PORT || 3000;

// CORS: izinkan localhost (dev) dan URL Vercel (production)
const allowedOrigins = [
  'http://localhost:5173',
  process.env.FRONTEND_URL,          // isi di Railway: https://nama-app.vercel.app
].filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    // izinkan request tanpa origin (curl, Postman) dan origin yang terdaftar
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} tidak diizinkan.`));
  },
  credentials: true
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api/auth',      require('./routes/auth'));
app.use('/api/documents', require('./routes/documents'));
app.use('/api/chat',      require('./routes/chat'));
app.use('/api/notes',     require('./routes/notes'));

app.get('/api/health', (req, res) =>
  res.json({ status: 'OK', message: 'Backend Chatbot LLM KPwBI Riau berjalan.' })
);

app.use((req, res) =>
  res.status(404).json({ success: false, message: 'Endpoint tidak ditemukan.' })
);
app.use((err, req, res, next) => {
  console.error('Error:', err.message);
  res.status(500).json({ success: false, message: err.message || 'Kesalahan server.' });
});

async function start() {
  await testConnection();
  app.listen(PORT, () => {
    console.log(`🚀 Server: http://localhost:${PORT}`);
  });
}
start();
