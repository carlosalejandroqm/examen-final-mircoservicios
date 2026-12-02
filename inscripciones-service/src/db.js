const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  database: process.env.DB_NAME || 'inscripciones_db',
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS inscripciones (
  id                SERIAL PRIMARY KEY,
  estudiante_id     VARCHAR(30)  NOT NULL,
  nombre_estudiante VARCHAR(150) NOT NULL,
  correo            VARCHAR(150) NOT NULL,
  evento_id         INTEGER      NOT NULL,
  estado            VARCHAR(20)  NOT NULL DEFAULT 'ACTIVA'
                    CHECK (estado IN ('ACTIVA', 'CANCELADA')),
  creado_en         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  cancelado_en      TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_inscripcion_activa
  ON inscripciones (estudiante_id, evento_id) WHERE estado = 'ACTIVA';
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function init(intentos = 15) {
  for (let i = 1; i <= intentos; i++) {
    try {
      await pool.query(SCHEMA);
      console.log('Base de datos de inscripciones lista');
      return;
    } catch (err) {
      console.log(`Esperando base de datos (${i}/${intentos}): ${err.message}`);
      await sleep(2000);
    }
  }
  throw new Error('No fue posible conectar con la base de datos de inscripciones');
}

module.exports = { pool, init };
