/**
 * Cliente de la API ReviewSense (modelo de sentimiento desplegado en Modal).
 *
 * - Se llama SOLO desde el backend: la clave nunca llega al frontend.
 * - Solo se envía el texto del comentario, nunca datos del cliente.
 * - La API se apaga tras 5 min sin uso; la primera llamada puede tardar 20-40 s,
 *   por eso el tiempo de espera por defecto es de 45 s (ML_TIMEOUT_MS para cambiarlo).
 */

const CATEGORIAS_VALIDAS = ['negativo', 'dudoso', 'positivo'];

/**
 * Clasifica un texto con ReviewSense.
 * Nunca lanza excepciones: si algo falla devuelve { ok: false, error }.
 *
 * @param {string} texto
 * @returns {Promise<{ ok: true, categoria, prob_negativa, truncado, modelo } | { ok: false, error: string }>}
 */
async function clasificarTexto(texto) {
  const url = process.env.ML_URL;
  const apiKey = process.env.ML_API_KEY;
  const timeoutMs = Number(process.env.ML_TIMEOUT_MS) || 45000;

  if (!url || !apiKey) return { ok: false, error: 'ML_URL o ML_API_KEY no configuradas' };

  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), timeoutMs);

  try {
    const respuesta = await fetch(`${url.replace(/\/$/, '')}/clasificar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify({ texto }),
      signal: controlador.signal,
    });

    if (!respuesta.ok) return { ok: false, error: `HTTP ${respuesta.status}` };

    const datos = await respuesta.json();
    if (!CATEGORIAS_VALIDAS.includes(datos.categoria) || typeof datos.prob_negativa !== 'number') {
      return { ok: false, error: 'Respuesta inválida del modelo' };
    }

    return {
      ok: true,
      categoria: datos.categoria,
      prob_negativa: datos.prob_negativa,
      truncado: datos.truncado === true,
      modelo: datos.modelo || null,
    };
  } catch (error) {
    const motivo = error.name === 'AbortError' ? `Tiempo de espera agotado (${timeoutMs} ms)` : error.message;
    return { ok: false, error: motivo };
  } finally {
    clearTimeout(temporizador);
  }
}

module.exports = { clasificarTexto };
