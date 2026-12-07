/**
 * Tabla de decisión de moderación de comentarios.
 *
 * Función PURA: no accede a la BD ni a la red. Recibe la clasificación del
 * modelo ReviewSense y las estrellas que puso el cliente, y decide qué pasa
 * con el comentario. Nunca modifica las estrellas.
 *
 * La moderación busca contradicciones, spam o contenido inapropiado; NO oculta
 * críticas: una queja coherente (texto negativo + 1-2★) se publica igual.
 *
 * Las reglas se evalúan en este orden (la primera que aplica gana):
 *  1. truncado            → pendiente, admin
 *  2. dudoso              → pendiente, admin
 *  3. 3 estrellas         → pendiente, admin
 *  4. negativo + 4-5★     → pendiente, dueño
 *  5. positivo + 1-2★     → pendiente, dueño
 *  6. negativo + 1-2★     → publicado, aviso al dueño
 *  7. positivo + 4-5★     → publicado, sin aviso
 *
 * @param {{ categoria: 'negativo'|'dudoso'|'positivo', truncado?: boolean }} clasificacion
 * @param {number} estrellas  Entero de 1 a 5 elegido por el cliente
 * @returns {{ estado: 'publicado'|'pendiente', asignadoA: 'dueno'|'admin'|null,
 *             notificarA: 'dueno'|'admin'|null, motivo: string }}
 */
function decidirModeracion(clasificacion, estrellas) {
  const { categoria, truncado } = clasificacion || {};

  if (truncado === true) {
    return { estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Reseña larga: el modelo solo leyó el inicio' };
  }
  if (categoria === 'dudoso') {
    return { estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Sentimiento dudoso' };
  }
  if (estrellas === 3) {
    return { estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Calificación neutra' };
  }
  if (categoria === 'negativo' && estrellas >= 4) {
    return { estado: 'pendiente', asignadoA: 'dueno', notificarA: 'dueno', motivo: 'Contradicción: texto negativo, muchas estrellas' };
  }
  if (categoria === 'positivo' && estrellas <= 2) {
    return { estado: 'pendiente', asignadoA: 'dueno', notificarA: 'dueno', motivo: 'Contradicción: texto positivo, pocas estrellas' };
  }
  if (categoria === 'negativo' && estrellas <= 2) {
    return { estado: 'publicado', asignadoA: null, notificarA: 'dueno', motivo: 'Queja coherente: puedes responder' };
  }
  if (categoria === 'positivo' && estrellas >= 4) {
    return { estado: 'publicado', asignadoA: null, notificarA: null, motivo: 'Comentario positivo coherente' };
  }

  // Respuesta inesperada del modelo: nunca publicar sin una clasificación válida
  return { estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Sin clasificar' };
}

// Resultado fijo cuando la API del modelo falla, responde 401 o no contesta a tiempo
const DECISION_SIN_CLASIFICAR = Object.freeze({
  estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Sin clasificar',
});

module.exports = { decidirModeracion, DECISION_SIN_CLASIFICAR };
