/**
 * Supabase simulado EN MEMORIA para pruebas.
 *
 * Imita la parte del query builder de @supabase/supabase-js que usan los
 * controladores (select/insert/update, eq/neq/lt, order/range/limit, single y
 * columnas embebidas "alias:columna_fk(campos)"). No toca la BD real.
 *
 * Uso:
 *   jest.mock('../config/db', () => require('./helpers/fakeSupabase').crearFakeSupabase(relaciones));
 */

// Divide "a, b, c(x, y)" por comas de primer nivel (ignora las que están entre paréntesis)
function dividirSelect(str) {
  const partes = [];
  let nivel = 0, actual = '';
  for (const ch of str) {
    if (ch === '(') nivel++;
    if (ch === ')') nivel--;
    if (ch === ',' && nivel === 0) { partes.push(actual.trim()); actual = ''; } else actual += ch;
  }
  if (actual.trim()) partes.push(actual.trim());
  return partes;
}

function crearFakeSupabase(relaciones = {}) {
  let tablas = {};
  let contador = 0;

  const tabla = (nombre) => (tablas[nombre] = tablas[nombre] || []);

  // Valores por defecto que pondría Postgres en cada tabla
  const DEFAULTS = {
    comentarios: () => ({
      estado: 'pendiente', truncado: false, categoria: null, prob_negativa: null, modelo: null,
      asignado_a: null, motivo: null, motivo_reporte: null, comentario_reporte: null, fecha_reporte: null,
      decision_humana: null, motivo_rechazo: null, revisado_por: null, fecha_revision: null,
      respuesta_dueno: null, fecha_respuesta: null,
    }),
    notificaciones: () => ({ leida: false }),
  };

  // Aplica la proyección del select, incluidas las columnas embebidas por FK
  function proyectar(fila, selectStr) {
    const partes = dividirSelect(selectStr || '*');
    const salida = {};
    for (const parte of partes) {
      const embebida = parte.match(/^(\w+):(\w+)\((.*)\)$/);
      if (parte === '*') {
        Object.assign(salida, fila);
      } else if (embebida) {
        const [, alias, columna, campos] = embebida;
        const relacionada = tabla(relaciones[columna]).find(r => r.id === fila[columna]);
        salida[alias] = relacionada ? proyectar(relacionada, campos) : null;
      } else {
        salida[parte] = fila[parte];
      }
    }
    return salida;
  }

  class Consulta {
    constructor(nombre) {
      this.nombre = nombre;
      this.op = 'select';
      this.filtros = [];
      this.orden = [];
      this.selectStr = '*';
      this.devolver = true;
    }
    select(str = '*') { this.selectStr = str; this.devolver = true; return this; }
    insert(filas) { this.op = 'insert'; this.payload = [].concat(filas); this.devolver = false; return this; }
    update(cambios) { this.op = 'update'; this.payload = cambios; this.devolver = false; return this; }
    eq(c, v) { this.filtros.push(r => r[c] === v); return this; }
    neq(c, v) { this.filtros.push(r => r[c] !== v); return this; }
    lt(c, v) { this.filtros.push(r => r[c] < v); return this; }
    order(c, { ascending = true } = {}) { this.orden.push([c, ascending]); return this; }
    range(desde, hasta) { this.rango = [desde, hasta]; return this; }
    limit(n) { this.limite = n; return this; }
    single() { this.unico = true; return this; }
    then(resolver, rechazar) { return Promise.resolve().then(() => this.ejecutar()).then(resolver, rechazar); }

    ejecutar() {
      const filas = tabla(this.nombre);
      let resultado;

      if (this.op === 'insert') {
        resultado = [];
        for (const nueva of this.payload) {
          // Índice único parcial de comentarios (tienda_id, cliente_id) WHERE estado <> 'rechazado'
          if (this.nombre === 'comentarios' && filas.some(r =>
            r.tienda_id === nueva.tienda_id && r.cliente_id === nueva.cliente_id && r.estado !== 'rechazado')) {
            return { data: null, error: { code: '23505', message: 'duplicate key' } };
          }
          const fila = {
            id: `${this.nombre}-${++contador}`,
            fecha_creacion: new Date(Date.now() + contador).toISOString(),
            ...(DEFAULTS[this.nombre] ? DEFAULTS[this.nombre]() : {}),
            ...nueva,
          };
          filas.push(fila);
          resultado.push(fila);
        }
      } else {
        resultado = filas.filter(r => this.filtros.every(f => f(r)));
        if (this.op === 'update') resultado.forEach(r => Object.assign(r, this.payload));
      }

      if (this.op === 'select') {
        resultado = [...resultado];
        for (const [c, asc] of [...this.orden].reverse()) {
          resultado.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
        }
        if (this.rango) resultado = resultado.slice(this.rango[0], this.rango[1] + 1);
        if (this.limite !== undefined) resultado = resultado.slice(0, this.limite);
      }

      if (!this.devolver) return { data: null, error: null };

      const datos = resultado.map(r => proyectar(r, this.selectStr));
      if (this.unico) {
        return datos.length === 1
          ? { data: datos[0], error: null }
          : { data: null, error: { code: 'PGRST116', message: 'No se encontró una única fila' } };
      }
      return { data: datos, error: null };
    }
  }

  return {
    from: (nombre) => new Consulta(nombre),
    // Helpers solo para pruebas
    _reset: () => { tablas = {}; contador = 0; },
    _tabla: tabla,
  };
}

module.exports = { crearFakeSupabase };
