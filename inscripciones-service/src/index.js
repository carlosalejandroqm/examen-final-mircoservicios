const express = require('express');
const { pool, init } = require('./db');
const eventos = require('./eventosClient');

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT || 3000);
const CORREO_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function validarInscripcion(body) {
  const errores = [];
  const { estudiante_id, nombre_estudiante, correo, evento_id } = body;
  if (typeof estudiante_id !== 'string' || !estudiante_id.trim()) errores.push('estudiante_id es obligatorio');
  if (typeof nombre_estudiante !== 'string' || !nombre_estudiante.trim()) errores.push('nombre_estudiante es obligatorio');
  if (typeof correo !== 'string' || !CORREO_REGEX.test(correo)) errores.push('correo debe ser un correo válido');
  if (!Number.isInteger(evento_id) || evento_id <= 0) errores.push('evento_id debe ser un entero positivo');
  return errores;
}

async function compensarCupo(eventoId) {
  try {
    await eventos.liberarCupo(eventoId);
  } catch (err) {
    console.error(`No se pudo liberar el cupo del evento ${eventoId}: ${err.message}`);
  }
}

app.param('id', (req, res, next, id) => {
  if (!/^\d+$/.test(id)) return res.status(400).json({ error: 'id inválido' });
  next();
});

app.get('/health', h(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ servicio: 'inscripciones', estado: 'ok' });
}));

app.get('/inscripciones', h(async (req, res) => {
  const filtros = [];
  const valores = [];
  for (const campo of ['evento_id', 'estudiante_id', 'estado']) {
    if (req.query[campo] !== undefined) {
      valores.push(campo === 'estado' ? String(req.query[campo]).toUpperCase() : req.query[campo]);
      filtros.push(`${campo} = $${valores.length}`);
    }
  }
  if (req.query.evento_id !== undefined && !/^\d+$/.test(req.query.evento_id)) {
    return res.status(400).json({ error: 'evento_id inválido' });
  }
  const where = filtros.length ? `WHERE ${filtros.join(' AND ')}` : '';
  const { rows } = await pool.query(`SELECT * FROM inscripciones ${where} ORDER BY creado_en DESC`, valores);
  res.json(rows);
}));

app.get('/inscripciones/:id', h(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM inscripciones WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Inscripción no encontrada' });

  const inscripcion = rows[0];
  try {
    const { status, body } = await eventos.obtenerEvento(inscripcion.evento_id);
    inscripcion.evento = status === 200 ? body : null;
  } catch {
    inscripcion.evento = null;
  }
  res.json(inscripcion);
}));

app.post('/inscripciones', h(async (req, res) => {
  const errores = validarInscripcion(req.body);
  if (errores.length) return res.status(400).json({ errores });

  const estudiante_id = req.body.estudiante_id.trim();
  const nombre_estudiante = req.body.nombre_estudiante.trim();
  const correo = req.body.correo.trim().toLowerCase();
  const { evento_id } = req.body;

  const duplicada = await pool.query(
    `SELECT 1 FROM inscripciones WHERE estudiante_id = $1 AND evento_id = $2 AND estado = 'ACTIVA'`,
    [estudiante_id, evento_id]
  );
  if (duplicada.rowCount) {
    return res.status(409).json({ error: 'El estudiante ya está inscrito en este evento' });
  }

  const reserva = await eventos.reservarCupo(evento_id);
  if (reserva.status === 404) return res.status(404).json({ error: 'El evento no existe' });
  if (reserva.status === 409) return res.status(409).json({ error: 'No hay cupos disponibles para este evento' });
  if (reserva.status !== 200) return res.status(502).json({ error: 'Respuesta inesperada del servicio de eventos' });

  try {
    const { rows } = await pool.query(
      `INSERT INTO inscripciones (estudiante_id, nombre_estudiante, correo, evento_id)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [estudiante_id, nombre_estudiante, correo, evento_id]
    );
    res.status(201).json({ ...rows[0], evento: reserva.body });
  } catch (err) {
    await compensarCupo(evento_id);
    if (err.code === '23505') {
      return res.status(409).json({ error: 'El estudiante ya está inscrito en este evento' });
    }
    throw err;
  }
}));

app.delete('/inscripciones/:id', h(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE inscripciones SET estado = 'CANCELADA', cancelado_en = NOW()
     WHERE id = $1 AND estado = 'ACTIVA' RETURNING *`,
    [req.params.id]
  );
  if (!rows.length) {
    const existe = await pool.query('SELECT 1 FROM inscripciones WHERE id = $1', [req.params.id]);
    if (!existe.rowCount) return res.status(404).json({ error: 'Inscripción no encontrada' });
    return res.status(409).json({ error: 'La inscripción ya estaba cancelada' });
  }

  const inscripcion = rows[0];
  try {
    await eventos.liberarCupo(inscripcion.evento_id);
  } catch (err) {
    await pool.query(
      `UPDATE inscripciones SET estado = 'ACTIVA', cancelado_en = NULL WHERE id = $1`,
      [inscripcion.id]
    );
    throw err;
  }
  res.json(inscripcion);
}));

app.use((_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
  if (err instanceof eventos.EventosNoDisponibleError) {
    console.error(err.message);
    return res.status(503).json({ error: 'El servicio de eventos no está disponible, intente más tarde' });
  }
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

init()
  .then(() => app.listen(PORT, () => console.log(`Servicio de inscripciones escuchando en el puerto ${PORT}`)))
  .catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
