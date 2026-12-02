const EVENTOS_URL = process.env.EVENTOS_URL || 'http://localhost:3001';
const TIMEOUT_MS = Number(process.env.EVENTOS_TIMEOUT_MS || 5000);

class EventosNoDisponibleError extends Error {}

async function llamar(metodo, ruta) {
  let resp;
  try {
    resp = await fetch(`${EVENTOS_URL}${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new EventosNoDisponibleError(`Servicio de eventos no disponible: ${err.message}`);
  }
  if (resp.status >= 500) {
    throw new EventosNoDisponibleError(`Servicio de eventos respondió ${resp.status}`);
  }
  const body = resp.status === 204 ? null : await resp.json().catch(() => null);
  return { status: resp.status, body };
}

module.exports = {
  EventosNoDisponibleError,
  obtenerEvento: (id) => llamar('GET', `/eventos/${id}`),
  reservarCupo: (id) => llamar('POST', `/eventos/${id}/reservar`),
  liberarCupo: (id) => llamar('POST', `/eventos/${id}/liberar`),
};
