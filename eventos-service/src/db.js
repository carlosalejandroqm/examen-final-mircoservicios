const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  database: process.env.DB_NAME || 'eventos_db',
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS eventos (
  id                SERIAL PRIMARY KEY,
  nombre            VARCHAR(150) NOT NULL,
  descripcion       TEXT,
  lugar             VARCHAR(150),
  fecha             TIMESTAMPTZ  NOT NULL,
  cupo_total        INTEGER      NOT NULL CHECK (cupo_total > 0),
  cupos_disponibles INTEGER      NOT NULL CHECK (cupos_disponibles >= 0),
  creado_en         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT cupos_validos CHECK (cupos_disponibles <= cupo_total)
);
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function init(intentos = 15) {
  for (let i = 1; i <= intentos; i++) {
    try {
      await pool.query(SCHEMA);
      console.log('Base de datos de eventos lista');
      return;
    } catch (err) {
      console.log(`Esperando base de datos (${i}/${intentos}): ${err.message}`);
      await sleep(2000);
    }
  }
  throw new Error('No fue posible conectar con la base de datos de eventos');
}

module.exports = { pool, init };
