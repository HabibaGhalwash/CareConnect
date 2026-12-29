require('dotenv').config();

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    ca: fs.readFileSync(
      path.join(__dirname, '../supabase-ca.crt')
    ).toString(),
    rejectUnauthorized: true
  },
  max: 5
});

module.exports = pool;