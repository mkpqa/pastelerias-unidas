/**
 * PRUEBAS DE INTEGRACIÓN — ENDPOINT DE COMENTARIOS CON MODERACIÓN POR IA
 * Sistema: Pastelerías Unidas
 * Framework: Jest + Supertest
 *
 * - Supabase se reemplaza por una BD simulada en memoria (no toca la BD real).
 * - La API ReviewSense se simula con un mock de fetch.
 * Cubre: flujo completo ("prueba clave"), API caída, 401, tiempo de espera agotado,
 * permisos por rol, reintento, escalado a los 3 días y notificaciones.
 */

jest.mock('../config/db', () => require('./helpers/fakeSupabase').crearFakeSupabase({
  tienda_id: 'tiendas',
  cliente_id: 'usuarios',
  producto_id: 'productos',
  comentario_id: 'comentarios',
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../server');
const { esperarClasificaciones } = require('../controllers/comentario.controller');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba';
process.env.JWT_EXPIRE = process.env.JWT_EXPIRE || '1h';

// ─── Datos de prueba ────────────────────────────────────────────────────────
const USUARIOS = {
  cliente:  { id: 'u-cliente',  nombre: 'Ana Pérez',         email: 'ana@test.com',  rol: 'cliente' },
  cliente2: { id: 'u-cliente2', nombre: 'luis@gmail.com',    email: 'luis@gmail.com', rol: 'cliente' },
  dueno1:   { id: 'u-dueno1',   nombre: 'Dueña Dulce Hogar', email: 'd1@test.com',   rol: 'vendedor' },
  dueno2:   { id: 'u-dueno2',   nombre: 'Dueño Tortas Sol',  email: 'd2@test.com',   rol: 'vendedor' },
  admin:    { id: 'u-admin',    nombre: 'Admin',             email: 'admin@test.com', rol: 'admin' },
};
const TIENDA1 = { id: 't-1', nombre: 'Dulce Hogar', slug: 'dulce-hogar', usuario_id: 'u-dueno1', activa: true };
const TIENDA2 = { id: 't-2', nombre: 'Tortas Sol',  slug: 'tortas-sol',  usuario_id: 'u-dueno2', activa: true };

const token = (u) => `Bearer ${jwt.sign({ id: u.id, rol: u.rol }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;

// Respuesta simulada de ReviewSense
const respuestaModelo = (categoria, prob, extra = {}) => ({
  ok: true, status: 200,
  json: async () => ({ categoria, prob_negativa: prob, umbral: 0.44, zona_dudosa: 0.25, truncado: false, modelo: 'encoder_ajustado_v1', ms: 38, ...extra }),
});

// Publica un comentario y espera a que termine la clasificación en segundo plano
const comentar = async (usuario, tiendaId, estrellas, texto) => {
  const res = await request(app).post('/api/comentarios')
    .set('Authorization', token(usuario))
    .send({ tiendaId, estrellas, texto });
  await esperarClasificaciones();
  return res;
};

const comentarios = () => db._tabla('comentarios');
const notificacionesDe = (usuarioId) => db._tabla('notificaciones').filter(n => n.destinatario_id === usuarioId);

beforeEach(() => {
  db._reset();
  db._tabla('usuarios').push(...Object.values(USUARIOS).map(u => ({ ...u })));
  db._tabla('tiendas').push({ ...TIENDA1 }, { ...TIENDA2 });
  db._tabla('productos').push(
    { id: 'p-torta', nombre: 'Torta de Vainilla', tienda_id: 't-1' },
    { id: 'p-ajeno', nombre: 'Pie de Limón', tienda_id: 't-2' },
  );

  process.env.ML_URL = 'https://ml.test';
  process.env.ML_API_KEY = 'clave-de-prueba';
  process.env.ML_TIMEOUT_MS = '45000';
  global.fetch = jest.fn();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('MÓDULO 08 — Comentarios con moderación por IA', () => {

  // ─── Prueba clave ─────────────────────────────────────────────────────────
  describe('Prueba clave (flujo completo)', () => {
    it('1-3) Texto negativo con 5★ → pendiente (dueño) → reportado → rechazado y en el CSV', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('negativo', 0.93));

      // 1) El cliente comenta: respuesta inmediata, queda pendiente para el dueño y no es visible
      const res = await comentar(USUARIOS.cliente, 't-1', 5, 'Pésimo, la crema estaba agria');
      expect(res.status).toBe(201);
      expect(res.body.mensaje).toBe('Gracias, tu comentario será visible cuando se revise.');

      const [c] = comentarios();
      expect(c).toMatchObject({ estado: 'pendiente', asignado_a: 'dueno', estrellas: 5, categoria: 'negativo',
        motivo: 'Contradicción: texto negativo, muchas estrellas' });
      expect(notificacionesDe('u-dueno1')).toEqual([expect.objectContaining({ tipo: 'contradiccion', comentario_id: c.id })]);

      let publica = await request(app).get('/api/comentarios/tienda/t-1');
      expect(publica.body.comentarios).toHaveLength(0);

      // 2) El dueño lo reporta como posible reseña falsa → reportado, aviso al admin
      const rep = await request(app).put(`/api/comentarios/${c.id}/reportar`)
        .set('Authorization', token(USUARIOS.dueno1))
        .send({ motivo: 'Posible reseña falsa', comentario: 'Este cliente nunca compró' });
      expect(rep.status).toBe(200);
      expect(c).toMatchObject({ estado: 'reportado', asignado_a: 'admin', motivo_reporte: 'Posible reseña falsa' });
      expect(notificacionesDe('u-admin')).toEqual([expect.objectContaining({ tipo: 'reporte', comentario_id: c.id })]);

      const panel = await request(app).get('/api/comentarios/admin').set('Authorization', token(USUARIOS.admin));
      expect(panel.body.comentarios[0]).toMatchObject({
        estado: 'reportado', categoria: 'negativo', probNegativa: 0.93,
        motivoReporte: 'Posible reseña falsa', comentarioReporte: 'Este cliente nunca compró',
        tienda: { nombre: 'Dulce Hogar' },
      });

      // 3) El admin lo elimina con motivo → rechazado, sigue sin verse y aparece en el CSV
      const elim = await request(app).put(`/api/comentarios/admin/${c.id}/eliminar`)
        .set('Authorization', token(USUARIOS.admin))
        .send({ motivo: 'Reseña falsa' });
      expect(elim.status).toBe(200);
      expect(c).toMatchObject({ estado: 'rechazado', decision_humana: 'rechazado', motivo_rechazo: 'Reseña falsa', revisado_por: 'u-admin' });

      publica = await request(app).get('/api/comentarios/tienda/t-1');
      expect(publica.body.comentarios).toHaveLength(0);

      const csv = await request(app).get('/api/comentarios/admin/exportar').set('Authorization', token(USUARIOS.admin));
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text).toContain('texto,estrellas,categoria,prob_negativa,decision_humana,reportado_por_dueno');
      expect(csv.text).toContain('"Pésimo, la crema estaba agria",5,negativo,0.93,rechazado,si');
    });

    it('4) El mismo texto con 1★ en otra tienda → se publica y el dueño recibe aviso de "queja"', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('negativo', 0.93));

      await comentar(USUARIOS.cliente, 't-2', 1, 'Pésimo, la crema estaba agria');

      const [c] = comentarios();
      expect(c).toMatchObject({ estado: 'publicado', motivo: 'Queja coherente: puedes responder' });
      expect(notificacionesDe('u-dueno2')).toEqual([expect.objectContaining({ tipo: 'queja' })]);
      expect(notificacionesDe('u-admin')).toHaveLength(0);

      const publica = await request(app).get('/api/comentarios/tienda/t-2');
      expect(publica.body.resumen).toEqual({ promedio: 1, cantidad: 1 });
      expect(publica.body.comentarios[0]).toMatchObject({ nombre: 'Ana Pérez', estrellas: 1, texto: 'Pésimo, la crema estaba agria' });

      // El dueño puede responder UNA vez
      const r1 = await request(app).put(`/api/comentarios/${c.id}/responder`)
        .set('Authorization', token(USUARIOS.dueno2)).send({ respuesta: 'Lo sentimos, te contactaremos.' });
      expect(r1.status).toBe(200);
      const r2 = await request(app).put(`/api/comentarios/${c.id}/responder`)
        .set('Authorization', token(USUARIOS.dueno2)).send({ respuesta: 'Otra' });
      expect(r2.status).toBe(409);
    });
  });

  // ─── Respuesta inmediata y privacidad ──────────────────────────────────────
  describe('Creación del comentario', () => {
    it('Responde de inmediato con "Clasificando" mientras el modelo aún no contesta', async () => {
      let responderModelo;
      global.fetch.mockReturnValue(new Promise(r => { responderModelo = r; }));

      const res = await request(app).post('/api/comentarios')
        .set('Authorization', token(USUARIOS.cliente))
        .send({ tiendaId: 't-1', estrellas: 5, texto: 'Riquísima la torta, llegó a tiempo' });

      expect(res.status).toBe(201);
      expect(comentarios()[0]).toMatchObject({ estado: 'pendiente', motivo: 'Clasificando' });

      responderModelo(respuestaModelo('positivo', 0.03));
      await esperarClasificaciones();
      expect(comentarios()[0]).toMatchObject({ estado: 'publicado', motivo: 'Comentario positivo coherente' });
    });

    it('Al modelo solo se le envía el texto y la clave va en la cabecera X-API-Key', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('positivo', 0.03));
      await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima la torta');

      const [url, opciones] = global.fetch.mock.calls[0];
      expect(url).toBe('https://ml.test/clasificar');
      expect(opciones.headers['X-API-Key']).toBe('clave-de-prueba');
      expect(JSON.parse(opciones.body)).toEqual({ texto: 'Riquísima la torta' });
    });

    it('La página pública no expone categoría ni probabilidad, y oculta emails como nombre', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('positivo', 0.03));
      await comentar(USUARIOS.cliente2, 't-1', 5, 'Excelente');

      const publica = await request(app).get('/api/comentarios/tienda/t-1');
      const c = publica.body.comentarios[0];
      expect(c.nombre).toBe('luis');
      expect(c).not.toHaveProperty('categoria');
      expect(c).not.toHaveProperty('probNegativa');
      expect(c).not.toHaveProperty('estado');
    });

    it('Sin sesión → 401; vendedor o admin → 403', async () => {
      const sin = await request(app).post('/api/comentarios').send({ tiendaId: 't-1', estrellas: 5, texto: 'Hola' });
      expect(sin.status).toBe(401);
      for (const u of [USUARIOS.dueno1, USUARIOS.admin]) {
        const r = await request(app).post('/api/comentarios').set('Authorization', token(u))
          .send({ tiendaId: 't-1', estrellas: 5, texto: 'Hola' });
        expect(r.status).toBe(403);
      }
      expect(comentarios()).toHaveLength(0);
    });

    it('Valida estrellas (1-5 enteras) y texto (no vacío, máx. 2000)', async () => {
      const casos = [
        { estrellas: 0, texto: 'Hola' }, { estrellas: 6, texto: 'Hola' }, { estrellas: 4.5, texto: 'Hola' },
        { estrellas: 5, texto: '   ' }, { estrellas: 5, texto: 'a'.repeat(2001) },
      ];
      for (const caso of casos) {
        const r = await request(app).post('/api/comentarios').set('Authorization', token(USUARIOS.cliente))
          .send({ tiendaId: 't-1', ...caso });
        expect(r.status).toBe(400);
      }
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('Un cliente puede escribir varios comentarios en la misma tienda', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('positivo', 0.03));
      const r1 = await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima la torta');
      const r2 = await comentar(USUARIOS.cliente, 't-1', 4, 'Los cupcakes también muy buenos');
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(comentarios()).toHaveLength(2);

      const publica = await request(app).get('/api/comentarios/tienda/t-1');
      expect(publica.body.resumen).toEqual({ promedio: 4.5, cantidad: 2 });
    });

    it('Se puede vincular a un producto de la tienda sin haberlo comprado, y se muestra su nombre', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('positivo', 0.03));
      const res = await request(app).post('/api/comentarios').set('Authorization', token(USUARIOS.cliente))
        .send({ tiendaId: 't-1', estrellas: 5, texto: 'Se ve deliciosa', productoId: 'p-torta' });
      await esperarClasificaciones();
      expect(res.status).toBe(201);
      expect(comentarios()[0].producto_id).toBe('p-torta');
      expect(db._tabla('pedidos')).toHaveLength(0); // el cliente no compró nada

      const publica = await request(app).get('/api/comentarios/tienda/t-1');
      expect(publica.body.comentarios[0].producto).toEqual({ id: 'p-torta', nombre: 'Torta de Vainilla' });

      const dueno = await request(app).get('/api/comentarios/mi-tienda').set('Authorization', token(USUARIOS.dueno1));
      expect(dueno.body.comentarios[0].producto).toEqual({ id: 'p-torta', nombre: 'Torta de Vainilla' });

      // Al modelo le sigue llegando solo el texto
      expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ texto: 'Se ve deliciosa' });
    });

    it('El producto es opcional y debe pertenecer a la tienda', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('positivo', 0.03));
      const sinProducto = await comentar(USUARIOS.cliente, 't-1', 5, 'Todo bien');
      expect(sinProducto.status).toBe(201);
      expect(comentarios()[0].producto_id).toBeNull();

      for (const productoId of ['p-ajeno', 'p-inexistente']) {
        const r = await request(app).post('/api/comentarios').set('Authorization', token(USUARIOS.cliente))
          .send({ tiendaId: 't-1', estrellas: 5, texto: 'Hola', productoId });
        expect(r.status).toBe(400);
      }
      expect(comentarios()).toHaveLength(1);
    });
  });

  // ─── Fallos de la API del modelo ───────────────────────────────────────────
  describe('API del modelo con fallos → "Sin clasificar" (nunca se publica)', () => {
    const verificarSinClasificar = () => {
      const [c] = comentarios();
      expect(c).toMatchObject({ estado: 'pendiente', asignado_a: 'admin', motivo: 'Sin clasificar', categoria: null });
      expect(notificacionesDe('u-admin')).toEqual([expect.objectContaining({ tipo: 'revision', comentario_id: c.id })]);
    };

    it('API caída (error de red)', async () => {
      global.fetch.mockRejectedValue(new Error('connect ECONNREFUSED'));
      const res = await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima la torta');
      expect(res.status).toBe(201);
      verificarSinClasificar();
    });

    it('API responde 401 (clave inválida)', async () => {
      global.fetch.mockResolvedValue({ ok: false, status: 401, json: async () => ({ detail: 'No autorizado' }) });
      await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima la torta');
      verificarSinClasificar();
    });

    it('API no contesta a tiempo (tiempo de espera agotado)', async () => {
      process.env.ML_TIMEOUT_MS = '50';
      global.fetch.mockImplementation((url, { signal }) => new Promise((_, rechazar) => {
        signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rechazar(e); });
      }));
      await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima la torta');
      verificarSinClasificar();
    });

    it('Respuesta con formato inválido', async () => {
      global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ foo: 'bar' }) });
      await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima la torta');
      verificarSinClasificar();
    });

    it('"Reintentar clasificación" vuelve a llamar al modelo y aplica la tabla', async () => {
      global.fetch.mockRejectedValueOnce(new Error('caída'));
      await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima la torta');
      expect(comentarios()[0].motivo).toBe('Sin clasificar');

      global.fetch.mockResolvedValueOnce(respuestaModelo('positivo', 0.02));
      const r = await request(app).post(`/api/comentarios/admin/${comentarios()[0].id}/reintentar`)
        .set('Authorization', token(USUARIOS.admin));
      expect(r.status).toBe(200);
      expect(comentarios()[0]).toMatchObject({ estado: 'publicado', categoria: 'positivo' });
    });
  });

  // ─── Permisos del dueño y del admin ────────────────────────────────────────
  describe('Dueño y admin', () => {
    it('El dueño publica una contradicción; no puede tocar comentarios de otra tienda', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('positivo', 0.05));
      await comentar(USUARIOS.cliente, 't-1', 1, 'Me encantó todo');
      const [c] = comentarios();
      expect(c.asignado_a).toBe('dueno');

      const ajeno = await request(app).put(`/api/comentarios/${c.id}/publicar`).set('Authorization', token(USUARIOS.dueno2));
      expect(ajeno.status).toBe(404);

      const ok = await request(app).put(`/api/comentarios/${c.id}/publicar`).set('Authorization', token(USUARIOS.dueno1));
      expect(ok.status).toBe(200);
      expect(c).toMatchObject({ estado: 'publicado', decision_humana: 'publicado', revisado_por: 'u-dueno1', estrellas: 1 });
    });

    it('Panel del dueño: las acciones dependen del estado (sin pasar por notificaciones) y van primero', async () => {
      // Tres comentarios en este orden: publicado, pendiente para el dueño y pendiente para el admin
      global.fetch.mockResolvedValueOnce(respuestaModelo('positivo', 0.02));
      await comentar(USUARIOS.cliente, 't-1', 5, 'Riquísima');
      global.fetch.mockResolvedValueOnce(respuestaModelo('negativo', 0.95));
      await comentar(USUARIOS.cliente2, 't-1', 5, 'Pésimo, la crema estaba agria');
      db._tabla('usuarios').push({ id: 'u-cliente3', nombre: 'Rosa', email: 'r@test.com', rol: 'cliente' });
      global.fetch.mockResolvedValueOnce(respuestaModelo('dudoso', 0.3));
      await comentar({ id: 'u-cliente3', rol: 'cliente' }, 't-1', 4, 'Normal');

      // Entrar directo al panel, sin tocar ninguna notificación
      const panel = await request(app).get('/api/comentarios/mi-tienda').set('Authorization', token(USUARIOS.dueno1));
      expect(panel.status).toBe(200);
      expect(panel.body.porRevisar).toBe(1);
      expect(panel.body.comentarios.map(c => [c.texto, c.estado, c.asignadoA])).toEqual([
        ['Pésimo, la crema estaba agria', 'pendiente', 'dueno'], // requiere acción del dueño → primero
        ['Normal', 'pendiente', 'admin'],
        ['Riquísima', 'publicado', null],
      ]);
      expect(db._tabla('notificaciones').every(n => n.leida === false)).toBe(true);

      // Puede publicar directamente sin haber abierto la notificación
      const pendiente = panel.body.comentarios[0];
      const pub = await request(app).put(`/api/comentarios/${pendiente.id}/publicar`).set('Authorization', token(USUARIOS.dueno1));
      expect(pub.status).toBe(200);
    });

    it('Panel del dueño: un comentario aún "Clasificando" no tiene asignado (ni dueño ni admin)', async () => {
      let responderModelo;
      global.fetch.mockReturnValue(new Promise(r => { responderModelo = r; })); // el modelo no contesta todavía
      await request(app).post('/api/comentarios').set('Authorization', token(USUARIOS.cliente))
        .send({ tiendaId: 't-1', estrellas: 5, texto: 'Pésimo' });

      let panel = await request(app).get('/api/comentarios/mi-tienda').set('Authorization', token(USUARIOS.dueno1));
      expect(panel.body.comentarios[0]).toMatchObject({ estado: 'pendiente', asignadoA: null, motivo: 'Clasificando' });
      expect(panel.body.porRevisar).toBe(0);

      // Cuando el modelo contesta, al recargar el panel ya aparece asignado al dueño
      responderModelo(respuestaModelo('negativo', 0.95));
      await esperarClasificaciones();
      panel = await request(app).get('/api/comentarios/mi-tienda').set('Authorization', token(USUARIOS.dueno1));
      expect(panel.body.comentarios[0]).toMatchObject({ estado: 'pendiente', asignadoA: 'dueno' });
      expect(panel.body.porRevisar).toBe(1);
    });

    it('El dueño no puede publicar pendientes asignados al admin ni reportar con motivo fuera de la lista', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('dudoso', 0.3));
      await comentar(USUARIOS.cliente, 't-1', 4, 'Normal');
      const [c] = comentarios();

      const pub = await request(app).put(`/api/comentarios/${c.id}/publicar`).set('Authorization', token(USUARIOS.dueno1));
      expect(pub.status).toBe(400);
      const rep = await request(app).put(`/api/comentarios/${c.id}/reportar`)
        .set('Authorization', token(USUARIOS.dueno1)).send({ motivo: 'Es negativo' });
      expect(rep.status).toBe(400);
    });

    it('El admin no puede eliminar con motivo "es negativo"', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('dudoso', 0.3));
      await comentar(USUARIOS.cliente, 't-1', 4, 'Normal');
      const r = await request(app).put(`/api/comentarios/admin/${comentarios()[0].id}/eliminar`)
        .set('Authorization', token(USUARIOS.admin)).send({ motivo: 'Es negativo' });
      expect(r.status).toBe(400);
      expect(comentarios()[0].estado).toBe('pendiente');
    });

    it('Escalado: un pendiente del dueño sin acción en 3 días pasa al admin al cargar su panel', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('negativo', 0.9));
      await comentar(USUARIOS.cliente, 't-1', 5, 'Horrible');
      const [c] = comentarios();
      c.fecha_creacion = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();

      const panel = await request(app).get('/api/comentarios/admin').set('Authorization', token(USUARIOS.admin));
      expect(panel.body.comentarios).toHaveLength(1);
      expect(c.asignado_a).toBe('admin');
      expect(c.motivo).toContain('Escalado');
      expect(notificacionesDe('u-admin')).toEqual([expect.objectContaining({ tipo: 'revision' })]);
    });

    it('Comentarios atascados en "Clasificando" pasan a "Sin clasificar" al cargar el panel del admin', async () => {
      db._tabla('comentarios').push({
        id: 'c-atascado', tienda_id: 't-1', cliente_id: 'u-cliente', texto: 'x', estrellas: 5,
        estado: 'pendiente', motivo: 'Clasificando', asignado_a: null,
        fecha_creacion: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      });
      await request(app).get('/api/comentarios/admin').set('Authorization', token(USUARIOS.admin));
      expect(comentarios()[0]).toMatchObject({ estado: 'pendiente', motivo: 'Sin clasificar', asignado_a: 'admin' });
    });

    it('Las notificaciones se marcan como leídas una por una y solo por su destinatario', async () => {
      global.fetch.mockResolvedValue(respuestaModelo('negativo', 0.9));
      await comentar(USUARIOS.cliente, 't-1', 5, 'Horrible');
      await comentar(USUARIOS.cliente2, 't-1', 4, 'Malísimo');

      let lista = await request(app).get('/api/comentarios/notificaciones').set('Authorization', token(USUARIOS.dueno1));
      expect(lista.body.notificaciones).toHaveLength(2);

      const id = lista.body.notificaciones[0].id;
      const ajeno = await request(app).put(`/api/comentarios/notificaciones/${id}/leida`).set('Authorization', token(USUARIOS.dueno2));
      expect(ajeno.status).toBe(404);

      await request(app).put(`/api/comentarios/notificaciones/${id}/leida`).set('Authorization', token(USUARIOS.dueno1));
      lista = await request(app).get('/api/comentarios/notificaciones').set('Authorization', token(USUARIOS.dueno1));
      expect(lista.body.notificaciones).toHaveLength(1);
    });
  });
});
