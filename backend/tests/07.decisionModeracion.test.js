/**
 * PRUEBAS UNITARIAS — TABLA DE DECISIÓN DE MODERACIÓN
 * Sistema: Pastelerías Unidas
 * Framework: Jest
 * Cubre: una prueba por fila de la tabla (utils/decisionModeracion.js), en su orden de evaluación.
 * No usa BD ni red.
 */

const { decidirModeracion, DECISION_SIN_CLASIFICAR } = require('../utils/decisionModeracion');

describe('MÓDULO 07 — Tabla de decisión de moderación', () => {

  describe('Filas de la tabla (en orden de evaluación)', () => {
    it('Fila 1: truncado = true → pendiente, admin (aunque el texto sea positivo con 5★)', () => {
      expect(decidirModeracion({ categoria: 'positivo', truncado: true }, 5)).toEqual({
        estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin',
        motivo: 'Reseña larga: el modelo solo leyó el inicio',
      });
    });

    it('Fila 2: dudoso (cualquier estrella) → pendiente, admin', () => {
      for (const estrellas of [1, 2, 3, 4, 5]) {
        expect(decidirModeracion({ categoria: 'dudoso', truncado: false }, estrellas)).toEqual({
          estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Sentimiento dudoso',
        });
      }
    });

    it('Fila 3: 3 estrellas → pendiente, admin (con texto positivo o negativo)', () => {
      for (const categoria of ['positivo', 'negativo']) {
        expect(decidirModeracion({ categoria, truncado: false }, 3)).toEqual({
          estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Calificación neutra',
        });
      }
    });

    it('Fila 4: negativo + 4-5★ → pendiente, dueño (contradicción)', () => {
      for (const estrellas of [4, 5]) {
        expect(decidirModeracion({ categoria: 'negativo', truncado: false }, estrellas)).toEqual({
          estado: 'pendiente', asignadoA: 'dueno', notificarA: 'dueno',
          motivo: 'Contradicción: texto negativo, muchas estrellas',
        });
      }
    });

    it('Fila 5: positivo + 1-2★ → pendiente, dueño (contradicción)', () => {
      for (const estrellas of [1, 2]) {
        expect(decidirModeracion({ categoria: 'positivo', truncado: false }, estrellas)).toEqual({
          estado: 'pendiente', asignadoA: 'dueno', notificarA: 'dueno',
          motivo: 'Contradicción: texto positivo, pocas estrellas',
        });
      }
    });

    it('Fila 6: negativo + 1-2★ → PUBLICADO con aviso al dueño (las críticas no se ocultan)', () => {
      for (const estrellas of [1, 2]) {
        expect(decidirModeracion({ categoria: 'negativo', truncado: false }, estrellas)).toEqual({
          estado: 'publicado', asignadoA: null, notificarA: 'dueno',
          motivo: 'Queja coherente: puedes responder',
        });
      }
    });

    it('Fila 7: positivo + 4-5★ → publicado, sin aviso', () => {
      for (const estrellas of [4, 5]) {
        expect(decidirModeracion({ categoria: 'positivo', truncado: false }, estrellas)).toEqual({
          estado: 'publicado', asignadoA: null, notificarA: null,
          motivo: 'Comentario positivo coherente',
        });
      }
    });
  });

  describe('Garantías adicionales', () => {
    it('Nunca devuelve ni modifica estrellas', () => {
      const decision = decidirModeracion({ categoria: 'negativo', truncado: false }, 5);
      expect(decision).not.toHaveProperty('estrellas');
    });

    it('Una categoría inesperada nunca se publica: queda "Sin clasificar" para el admin', () => {
      expect(decidirModeracion({ categoria: 'raro' }, 5)).toEqual({ ...DECISION_SIN_CLASIFICAR });
      expect(decidirModeracion(null, 5).estado).toBe('pendiente');
    });

    it('DECISION_SIN_CLASIFICAR es pendiente y asignado al admin', () => {
      expect(DECISION_SIN_CLASIFICAR).toEqual({
        estado: 'pendiente', asignadoA: 'admin', notificarA: 'admin', motivo: 'Sin clasificar',
      });
    });
  });
});
