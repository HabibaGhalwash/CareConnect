const fs = require('fs');
const path = require('path');
require('dotenv').config();

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    ca: fs.readFileSync(
      path.join(__dirname, 'supabase-ca.crt')
    ).toString(),
    rejectUnauthorized: true
  }
});

async function testConnection() {
  try {
    const result = await pool.query(
      'SELECT COUNT(*) FROM public.parent'
    );

    console.log('Connected to Supabase successfully!');
    console.log('Total parents:', result.rows[0].count);
  } catch (error) {
    console.error('Connection failed');
  } finally {
    await pool.end();
  }
}

testConnection();