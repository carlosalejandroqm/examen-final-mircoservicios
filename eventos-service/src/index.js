const express = require('express');
const { pool, init } = require('./db');

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT || 3000);

function validarEvento(body, parcial = false) {
  const errores = [];
  const { nombre, fecha, cupo_total } = body;

  if (!parcial || nombre !== undefined) {
    if (typeof nombre !== 'string' || !nombre.trim()) errores.push('nombre es obligatorio');
  }
  if (!parcial || fecha !== undefined) {
    if (!fecha || Number.isNaN(Date.parse(fecha))) errores.push('fecha debe ser una fecha válida (ISO 8601)');
  }
  if (!parcial || cupo_total !== undefined) {
    if (!Number.isInteger(cupo_total) || cupo_total <= 0) errores.push('cupo_total debe ser un entero mayor que 0');
  }
  return errores;
}

const idValido = (id) => /^\d+$/.test(id);

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function noEncontradoOConflicto(id, res, mensajeConflicto) {
  const existe = await pool.query('SELECT 1 FROM eventos WHERE id = $1', [id]);
  if (!existe.rowCount) return res.status(404).json({ error: 'Evento no encontrado' });
  return res.status(409).json({ error: mensajeConflicto });
}

app.param('id', (req, res, next, id) => {
  if (!idValido(id)) return res.status(400).json({ error: 'id inválido' });
  next();
});

app.get('/health', h(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ servicio: 'eventos', estado: 'ok' });
}));

app.get('/eventos', h(async (req, res) => {
  const soloDisponibles = req.query.disponibles === 'true';
  const { rows } = await pool.query(
    `SELECT * FROM eventos ${soloDisponibles ? 'WHERE cupos_disponibles > 0' : ''} ORDER BY fecha`
  );
  res.json(rows);
}));

app.get('/eventos/:id', h(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM eventos WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Evento no encontrado' });
  res.json(rows[0]);
}));

app.post('/eventos', h(async (req, res) => {
  const errores = validarEvento(req.body);
  if (errores.length) return res.status(400).json({ errores });

  const { nombre, descripcion = null, lugar = null, fecha, cupo_total } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO eventos (nombre, descripcion, lugar, fecha, cupo_total, cupos_disponibles)
     VALUES ($1, $2, $3, $4, $5, $5) RETURNING *`,
    [nombre.trim(), descripcion, lugar, fecha, cupo_total]
  );
  res.status(201).json(rows[0]);
}));

app.put('/eventos/:id', h(async (req, res) => {
  const errores = validarEvento(req.body, true);
  if (errores.length) return res.status(400).json({ errores });

  const { nombre, descripcion, lugar, fecha, cupo_total } = req.body;
  const { rows } = await pool.query(
    `UPDATE eventos SET
       nombre            = COALESCE($2::text, nombre),
       descripcion       = COALESCE($3::text, descripcion),
       lugar             = COALESCE($4::text, lugar),
       fecha             = COALESCE($5::timestamptz, fecha),
       cupos_disponibles = cupos_disponibles + (COALESCE($6::int, cupo_total) - cupo_total),
       cupo_total        = COALESCE($6::int, cupo_total)
     WHERE id = $1
       AND cupos_disponibles + (COALESCE($6::int, cupo_total) - cupo_total) >= 0
     RETURNING *`,
    [req.params.id, nombre?.trim() ?? null, descripcion ?? null, lugar ?? null, fecha ?? null, cupo_total ?? null]
  );
  if (rows.length) return res.json(rows[0]);
  return noEncontradoOConflicto(req.params.id, res,
    'El nuevo cupo_total es menor que el número de estudiantes inscritos');
}));

app.delete('/eventos/:id', h(async (req, res) => {
  const { rowCount } = await pool.query(
    'DELETE FROM eventos WHERE id = $1 AND cupos_disponibles = cupo_total',
    [req.params.id]
  );
  if (rowCount) return res.status(204).end();
  return noEncontradoOConflicto(req.params.id, res,
    'No se puede eliminar un evento con estudiantes inscritos');
}));

app.post('/eventos/:id/reservar', h(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE eventos SET cupos_disponibles = cupos_disponibles - 1
     WHERE id = $1 AND cupos_disponibles > 0 RETURNING *`,
    [req.params.id]
  );
  if (rows.length) return res.json(rows[0]);
  return noEncontradoOConflicto(req.params.id, res, 'No hay cupos disponibles para este evento');
}));

app.post('/eventos/:id/liberar', h(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE eventos SET cupos_disponibles = cupos_disponibles + 1
     WHERE id = $1 AND cupos_disponibles < cupo_total RETURNING *`,
    [req.params.id]
  );
  if (rows.length) return res.json(rows[0]);
  return noEncontradoOConflicto(req.params.id, res, 'El evento ya tiene todos sus cupos libres');
}));

app.use((_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

init()
  .then(() => app.listen(PORT, () => console.log(`Servicio de eventos escuchando en el puerto ${PORT}`)))
  .catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
