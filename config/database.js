// backend/config/database.js
// PostgreSQL via Supabase — pakai library 'pg'
const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }   // wajib untuk Supabase
});

// Wrapper agar syntax query sama seperti mysql2:
// pool.execute(sql, params) → pool.query(sql, params)
// Bedanya: mysql2 pakai ?  sedangkan pg pakai $1 $2 $3
// Kita bungkus query() supaya otomatis konversi ? → $1 $2 $3
const originalQuery = pool.query.bind(pool);

pool.execute = (sql, params = []) => {
  // Konversi placeholder ? ke $1, $2, $3, ...
  let i = 0;
  const pgSql = sql.replace(/\?/g, () => `$${++i}`);
  return originalQuery(pgSql, params).then(res => [res.rows, res.fields]);
};

async function testConnection() {
  try {
    const client = await pool.connect();
    console.log('✅ Database PostgreSQL (Supabase) terhubung');
    client.release();
  } catch (err) {
    console.error('❌ Gagal koneksi database:', err.message);
    process.exit(1);
  }
}

module.exports = { pool, testConnection };
