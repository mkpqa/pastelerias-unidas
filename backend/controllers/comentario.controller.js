const supabase = require('../config/db');
const { clasificarTexto } = require('../services/reviewSense');
const { decidirModeracion, DECISION_SIN_CLASIFICAR } = require('../utils/decisionModeracion');

/**
 * Controlador: Comentarios con moderación por IA — Supabase PostgreSQL
 *
 * Tablas involucradas:
 *  - comentarios     (id, tienda_id, cliente_id, texto, estrellas, categoria, prob_negativa,
 *                     modelo, truncado, estado, asignado_a, motivo, ...)
 *  - notificaciones  (id, destinatario_id, tipo, comentario_id, leida, fecha_creacion)
 *
 * Reglas:
 *  - Las estrellas las pone SIEMPRE el cliente; el sistema nunca las modifica.
 *  - Solo los comentarios "publicado" se muestran en la página pública.
 *  - El dueño nunca borra ni edita: solo publica contradicciones, reporta o responde.
 *  - Solo el admin elimina (estado "rechazado"; la fila se conserva para auditoría y CSV).
 */

const MAX_TEXTO = 2000;
const MAX_RESPUESTA = 1000;
const MAX_COMENTARIO_REPORTE = 500;
const LIMITE_POR_PAGINA = 5;
const DIAS_ESCALADO = 3;
const MINUTOS_CLASIFICANDO = 2;

const MOTIVO_CLASIFICANDO = 'Clasificando';
const MOTIVO_SIN_CLASIFICAR = 'Sin clasificar';

// Listas cerradas de motivos (ninguna incluye "es negativo")
const MOTIVOS_REPORTE_DUENO = ['Spam', 'Ofensivo', 'Datos personales', 'No corresponde a la tienda', 'Posible reseña falsa'];
const MOTIVOS_RECHAZO_ADMIN = ['Spam', 'Ofensivo', 'Datos personales', 'No corresponde a la tienda', 'Reseña falsa'];

// Columnas embebidas por clave foránea (alias:columna_fk(campos))
const SELECT_ADMIN = '*, tienda:tienda_id(id, nombre, slug), cliente:cliente_id(nombre), producto:producto_id(id, nombre)';
const SELECT_CON_CLIENTE = '*, cliente:cliente_id(nombre), producto:producto_id(id, nombre)';

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

// Devuelve el id de la tienda del vendedor logueado (o null si no tiene)
const obtenerTiendaId = async (usuarioId) => {
  const { data, error } = await supabase
    .from('tiendas')
    .select('id')
    .eq('usuario_id', usuarioId)
    .single();
  return (error || !data) ? null : data.id;
};

// Nombre público del cliente: si es un email (login con Google), solo lo que va antes de la "@"
const nombreVisible = (nombre) => {
  if (!nombre) return 'Cliente';
  return nombre.includes('@') ? nombre.split('@')[0] : nombre;
};

// Ids de todos los usuarios con rol admin
const obtenerIdsAdmins = async () => {
  const { data, error } = await supabase.from('usuarios').select('id').eq('rol', 'admin');
  if (error) { console.error('obtenerIdsAdmins:', error); return []; }
  return (data || []).map(u => u.id);
};

// Id del dueño (vendedor) de una tienda
const obtenerDuenoTienda = async (tiendaId) => {
  const { data } = await supabase.from('tiendas').select('usuario_id').eq('id', tiendaId).single();
  return data?.usuario_id || null;
};

// Inserta una notificación por destinatario. Un error aquí no debe romper el flujo principal.
const crearNotificaciones = async (destinatarios, tipo, comentarioId) => {
  const filas = destinatarios.filter(Boolean).map(id => ({ destinatario_id: id, tipo, comentario_id: comentarioId }));
  if (filas.length === 0) return;
  const { error } = await supabase.from('notificaciones').insert(filas);
  if (error) console.error('crearNotificaciones:', error);
};

// Notifica al admin (todos los admins) con un tipo dado
const notificarAdmins = async (tipo, comentarioId) => {
  await crearNotificaciones(await obtenerIdsAdmins(), tipo, comentarioId);
};

// Aplica la notificación que pide la tabla de decisión
const notificarSegunDecision = async (comentario, decision) => {
  if (decision.notificarA === 'admin') {
    await notificarAdmins('revision', comentario.id);
  } else if (decision.notificarA === 'dueno') {
    const tipo = decision.estado === 'publicado' ? 'queja' : 'contradiccion';
    await crearNotificaciones([await obtenerDuenoTienda(comentario.tienda_id)], tipo, comentario.id);
  }
};

// Formato público: sin categoría, probabilidad ni datos de moderación
const formatearPublico = (c) => ({
  id: c.id,
  nombre: nombreVisible(c.cliente?.nombre),
  producto: c.producto ? { id: c.producto.id, nombre: c.producto.nombre } : null,
  estrellas: c.estrellas,
  texto: c.texto,
  fecha: c.fecha_creacion,
  respuesta: c.respuesta_dueno || null,
  fechaRespuesta: c.fecha_respuesta || null,
});

// Formato para el dueño: estado y motivo, sin la probabilidad del modelo
const formatearDueno = (c) => ({
  ...formatearPublico(c),
  estado: c.estado,
  asignadoA: c.asignado_a,
  motivo: c.motivo,
  motivoReporte: c.motivo_reporte,
  comentarioReporte: c.comentario_reporte,
  fechaReporte: c.fecha_reporte,
});

// Formato completo para el admin
const formatearAdmin = (c) => ({
  ...formatearDueno(c),
  tienda: c.tienda ? { id: c.tienda.id, nombre: c.tienda.nombre, slug: c.tienda.slug } : null,
  categoria: c.categoria,
  probNegativa: c.prob_negativa !== null && c.prob_negativa !== undefined ? Number(c.prob_negativa) : null,
  modelo: c.modelo,
  truncado: c.truncado,
  decisionHumana: c.decision_humana,
  motivoRechazo: c.motivo_rechazo,
  fechaRevision: c.fecha_revision,
});

// ─────────────────────────────────────────────
// Clasificación en segundo plano
// ─────────────────────────────────────────────

// Promesas de clasificación en curso (permite a las pruebas esperar a que terminen)
const clasificacionesEnCurso = new Set();

/**
 * Clasifica un comentario con ReviewSense y aplica la tabla de decisión.
 * Solo actúa si el comentario sigue pendiente con el motivo esperado; así no pisa
 * una decisión humana tomada mientras se esperaba al modelo.
 * Si la API falla, responde 401 o no contesta a tiempo → "Sin clasificar" (admin).
 */
const procesarClasificacion = async (comentarioId, motivoEsperado = MOTIVO_CLASIFICANDO) => {
  const { data: comentario } = await supabase
    .from('comentarios')
    .select('id, texto, estrellas, tienda_id, estado, motivo')
    .eq('id', comentarioId)
    .single();

  if (!comentario || comentario.estado !== 'pendiente' || comentario.motivo !== motivoEsperado) return null;

  // Solo se envía el texto, nunca datos del cliente
  const resultado = await clasificarTexto(comentario.texto);
  if (!resultado.ok) console.warn(`[ReviewSense] comentario ${comentarioId}: ${resultado.error}`);

  const decision = resultado.ok
    ? decidirModeracion(resultado, comentario.estrellas)
    : DECISION_SIN_CLASIFICAR;

  const cambios = {
    estado: decision.estado,
    asignado_a: decision.asignadoA,
    motivo: decision.motivo,
    ...(resultado.ok && {
      categoria: resultado.categoria,
      prob_negativa: resultado.prob_negativa,
      modelo: resultado.modelo,
      truncado: resultado.truncado,
    }),
  };

  const { data: actualizados, error } = await supabase
    .from('comentarios')
    .update(cambios)
    .eq('id', comentarioId)
    .eq('estado', 'pendiente')
    .eq('motivo', motivoEsperado)
    .select();

  if (error) { console.error('procesarClasificacion:', error); return null; }
  if (!actualizados || actualizados.length === 0) return null; // alguien actuó antes

  await notificarSegunDecision(actualizados[0], decision);
  return actualizados[0];
};

// Lanza la clasificación sin bloquear la respuesta HTTP
const lanzarClasificacion = (comentarioId) => {
  const promesa = procesarClasificacion(comentarioId)
    .catch(err => console.error('lanzarClasificacion:', err))
    .finally(() => clasificacionesEnCurso.delete(promesa));
  clasificacionesEnCurso.add(promesa);
};

// Solo para pruebas: espera a que terminen las clasificaciones en curso
const esperarClasificaciones = () => Promise.all([...clasificacionesEnCurso]);

// ============================================
// PÚBLICO
// ============================================

/**
 * GET /api/comentarios/tienda/:tiendaId?pagina=1
 * Resumen (promedio y cantidad) y lista paginada de comentarios PUBLICADOS.
 */
const obtenerComentariosPublicos = async (req, res) => {
  try {
    const { tiendaId } = req.params;
    const pagina = Math.max(parseInt(req.query.pagina) || 1, 1);
    const desde = (pagina - 1) * LIMITE_POR_PAGINA;

    const { data: todas, error: errorResumen } = await supabase
      .from('comentarios')
      .select('estrellas')
      .eq('tienda_id', tiendaId)
      .eq('estado', 'publicado');
    if (errorResumen) throw errorResumen;

    const cantidad = todas.length;
    const promedio = cantidad ? todas.reduce((s, c) => s + c.estrellas, 0) / cantidad : 0;

    const { data: comentarios, error } = await supabase
      .from('comentarios')
      .select(SELECT_CON_CLIENTE)
      .eq('tienda_id', tiendaId)
      .eq('estado', 'publicado')
      .order('fecha_creacion', { ascending: false })
      .range(desde, desde + LIMITE_POR_PAGINA - 1);
    if (error) throw error;

    res.json({
      exito: true,
      resumen: { promedio: Math.round(promedio * 10) / 10, cantidad },
      comentarios: comentarios.map(formatearPublico),
      hayMas: desde + comentarios.length < cantidad,
    });
  } catch (error) {
    console.error('obtenerComentariosPublicos:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al obtener comentarios.' });
  }
};

// ============================================
// CLIENTE
// ============================================

/**
 * POST /api/comentarios  { tiendaId, estrellas, texto, productoId? }
 * Un cliente puede escribir varios comentarios en la misma tienda.
 * `productoId` (opcional) vincula el comentario a un producto de esa tienda,
 * aunque el cliente no lo haya comprado.
 * Guarda el comentario como pendiente ("Clasificando"), responde de inmediato
 * y clasifica en segundo plano.
 */
const crearComentario = async (req, res) => {
  try {
    const { tiendaId } = req.body;
    const productoId = req.body.productoId || null;
    const estrellas = Number(req.body.estrellas);
    const texto = typeof req.body.texto === 'string' ? req.body.texto.trim() : '';

    if (!tiendaId) return res.status(400).json({ exito: false, mensaje: 'Falta la tienda.' });
    if (!Number.isInteger(estrellas) || estrellas < 1 || estrellas > 5) {
      return res.status(400).json({ exito: false, mensaje: 'Las estrellas deben ser un número entero de 1 a 5.' });
    }
    if (!texto) return res.status(400).json({ exito: false, mensaje: 'El comentario no puede estar vacío.' });
    if (texto.length > MAX_TEXTO) {
      return res.status(400).json({ exito: false, mensaje: `El comentario no puede superar ${MAX_TEXTO} caracteres.` });
    }

    const { data: tienda } = await supabase.from('tiendas').select('id, usuario_id').eq('id', tiendaId).single();
    if (!tienda) return res.status(404).json({ exito: false, mensaje: 'Tienda no encontrada.' });
    if (tienda.usuario_id === req.usuario.id) {
      return res.status(403).json({ exito: false, mensaje: 'No puedes comentar tu propia tienda.' });
    }

    // El producto (si se eligió) debe existir y ser de esta tienda; no se exige haberlo comprado
    if (productoId) {
      const { data: producto } = await supabase.from('productos').select('id, tienda_id').eq('id', productoId).single();
      if (!producto || producto.tienda_id !== tiendaId) {
        return res.status(400).json({ exito: false, mensaje: 'El producto no pertenece a esta tienda.' });
      }
    }

    const { data: comentario, error } = await supabase
      .from('comentarios')
      .insert([{
        tienda_id: tiendaId,
        cliente_id: req.usuario.id,
        producto_id: productoId,
        texto,
        estrellas,
        estado: 'pendiente',
        motivo: MOTIVO_CLASIFICANDO,
      }])
      .select('id')
      .single();

    if (error) throw error;

    lanzarClasificacion(comentario.id);

    res.status(201).json({ exito: true, mensaje: 'Gracias, tu comentario será visible cuando se revise.' });
  } catch (error) {
    console.error('crearComentario:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al enviar el comentario.' });
  }
};

// ============================================
// DUEÑO DE LA TIENDA (rol vendedor)
// ============================================

// Busca un comentario y verifica que pertenezca a la tienda del vendedor logueado
const obtenerComentarioDeMiTienda = async (req, res) => {
  const tiendaId = await obtenerTiendaId(req.usuario.id);
  if (!tiendaId) { res.status(404).json({ exito: false, mensaje: 'No tienes una tienda registrada.' }); return null; }

  const { data: comentario } = await supabase
    .from('comentarios')
    .select('*')
    .eq('id', req.params.id)
    .eq('tienda_id', tiendaId)
    .single();
  if (!comentario) { res.status(404).json({ exito: false, mensaje: 'Comentario no encontrado.' }); return null; }
  return comentario;
};

// ¿El comentario espera una acción del dueño? (pendiente y asignado a él)
const requiereAccionDueno = (c) => c.estado === 'pendiente' && c.asignado_a === 'dueno';

/**
 * GET /api/comentarios/mi-tienda
 * Todos los comentarios de la tienda del vendedor, con su estado.
 * Primero los que requieren su acción; dentro de cada grupo, del más reciente al más antiguo.
 * Devuelve también `porRevisar` (cuántos requieren su acción).
 */
const obtenerComentariosMiTienda = async (req, res) => {
  try {
    const tiendaId = await obtenerTiendaId(req.usuario.id);
    if (!tiendaId) return res.json({ exito: true, comentarios: [], porRevisar: 0 });

    const { data, error } = await supabase
      .from('comentarios')
      .select(SELECT_CON_CLIENTE)
      .eq('tienda_id', tiendaId)
      .order('fecha_creacion', { ascending: false });
    if (error) throw error;

    // sort es estable: conserva el orden por fecha dentro de cada grupo
    const ordenados = [...data].sort((a, b) => requiereAccionDueno(b) - requiereAccionDueno(a));

    res.json({
      exito: true,
      comentarios: ordenados.map(formatearDueno),
      porRevisar: ordenados.filter(requiereAccionDueno).length,
    });
  } catch (error) {
    console.error('obtenerComentariosMiTienda:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al obtener comentarios.' });
  }
};

/**
 * PUT /api/comentarios/:id/publicar
 * El dueño publica un pendiente por contradicción asignado a él.
 */
const publicarComoDueno = async (req, res) => {
  try {
    const comentario = await obtenerComentarioDeMiTienda(req, res);
    if (!comentario) return;
    if (comentario.estado !== 'pendiente' || comentario.asignado_a !== 'dueno') {
      return res.status(400).json({ exito: false, mensaje: 'Este comentario no está pendiente de tu revisión.' });
    }

    const { error } = await supabase
      .from('comentarios')
      .update({
        estado: 'publicado',
        decision_humana: 'publicado',
        revisado_por: req.usuario.id,
        fecha_revision: new Date().toISOString(),
      })
      .eq('id', comentario.id);
    if (error) throw error;

    res.json({ exito: true, mensaje: 'Comentario publicado.' });
  } catch (error) {
    console.error('publicarComoDueno:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al publicar el comentario.' });
  }
};

/**
 * PUT /api/comentarios/:id/reportar  { motivo, comentario? }
 * El dueño reporta al admin un pendiente por contradicción o un comentario ya publicado.
 */
const reportarComentario = async (req, res) => {
  try {
    const { motivo } = req.body;
    const nota = typeof req.body.comentario === 'string' ? req.body.comentario.trim() : '';

    if (!MOTIVOS_REPORTE_DUENO.includes(motivo)) {
      return res.status(400).json({ exito: false, mensaje: 'Elige un motivo de la lista.' });
    }
    if (nota.length > MAX_COMENTARIO_REPORTE) {
      return res.status(400).json({ exito: false, mensaje: `El comentario no puede superar ${MAX_COMENTARIO_REPORTE} caracteres.` });
    }

    const comentario = await obtenerComentarioDeMiTienda(req, res);
    if (!comentario) return;

    const reportable = comentario.estado === 'publicado'
      || (comentario.estado === 'pendiente' && comentario.asignado_a === 'dueno');
    if (!reportable) return res.status(400).json({ exito: false, mensaje: 'Este comentario no se puede reportar.' });

    const { error } = await supabase
      .from('comentarios')
      .update({
        estado: 'reportado',
        asignado_a: 'admin',
        motivo_reporte: motivo,
        comentario_reporte: nota || null,
        fecha_reporte: new Date().toISOString(),
      })
      .eq('id', comentario.id);
    if (error) throw error;

    await notificarAdmins('reporte', comentario.id);

    res.json({ exito: true, mensaje: 'Comentario reportado al administrador.' });
  } catch (error) {
    console.error('reportarComentario:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al reportar el comentario.' });
  }
};

/**
 * PUT /api/comentarios/:id/responder  { respuesta }
 * El dueño escribe UNA respuesta pública a un comentario publicado.
 */
const responderComentario = async (req, res) => {
  try {
    const respuesta = typeof req.body.respuesta === 'string' ? req.body.respuesta.trim() : '';
    if (!respuesta) return res.status(400).json({ exito: false, mensaje: 'La respuesta no puede estar vacía.' });
    if (respuesta.length > MAX_RESPUESTA) {
      return res.status(400).json({ exito: false, mensaje: `La respuesta no puede superar ${MAX_RESPUESTA} caracteres.` });
    }

    const comentario = await obtenerComentarioDeMiTienda(req, res);
    if (!comentario) return;
    if (comentario.estado !== 'publicado') {
      return res.status(400).json({ exito: false, mensaje: 'Solo puedes responder comentarios publicados.' });
    }
    if (comentario.respuesta_dueno) {
      return res.status(409).json({ exito: false, mensaje: 'Ya respondiste este comentario.' });
    }

    const { error } = await supabase
      .from('comentarios')
      .update({ respuesta_dueno: respuesta, fecha_respuesta: new Date().toISOString() })
      .eq('id', comentario.id);
    if (error) throw error;

    res.json({ exito: true, mensaje: 'Respuesta publicada.' });
  } catch (error) {
    console.error('responderComentario:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al responder el comentario.' });
  }
};

// ============================================
// ADMIN
// ============================================

/**
 * Revisiones automáticas que se ejecutan al cargar el panel del admin (sin tareas programadas):
 *  1. Pendientes asignados al dueño sin acción en 3 días → pasan al admin.
 *  2. Comentarios atascados en "Clasificando" más de 2 min (p. ej. el servidor se reinició)
 *     → "Sin clasificar" y asignados al admin. Nunca se publican sin clasificar.
 */
const aplicarRevisionesAutomaticas = async () => {
  const hace3Dias = new Date(Date.now() - DIAS_ESCALADO * 24 * 60 * 60 * 1000).toISOString();
  const hace2Min = new Date(Date.now() - MINUTOS_CLASIFICANDO * 60 * 1000).toISOString();

  const { data: sinAccion } = await supabase
    .from('comentarios')
    .select('id, motivo')
    .eq('estado', 'pendiente')
    .eq('asignado_a', 'dueno')
    .lt('fecha_creacion', hace3Dias);

  for (const c of sinAccion || []) {
    const { data: actualizados } = await supabase
      .from('comentarios')
      .update({ asignado_a: 'admin', motivo: `${c.motivo} · Escalado: el dueño no actuó en ${DIAS_ESCALADO} días` })
      .eq('id', c.id)
      .eq('estado', 'pendiente')
      .eq('asignado_a', 'dueno')
      .select('id');
    if (actualizados?.length) await notificarAdmins('revision', c.id);
  }

  const { data: atascados } = await supabase
    .from('comentarios')
    .select('id')
    .eq('estado', 'pendiente')
    .eq('motivo', MOTIVO_CLASIFICANDO)
    .lt('fecha_creacion', hace2Min);

  for (const c of atascados || []) {
    const { data: actualizados } = await supabase
      .from('comentarios')
      .update({ asignado_a: 'admin', motivo: MOTIVO_SIN_CLASIFICAR })
      .eq('id', c.id)
      .eq('estado', 'pendiente')
      .eq('motivo', MOTIVO_CLASIFICANDO)
      .select('id');
    if (actualizados?.length) await notificarAdmins('revision', c.id);
  }
};

/**
 * GET /api/comentarios/admin
 * Pendientes asignados al admin y reportados por dueños, de todas las tiendas.
 */
const obtenerComentariosAdmin = async (req, res) => {
  try {
    await aplicarRevisionesAutomaticas();

    const [pendientes, reportados] = await Promise.all([
      supabase.from('comentarios').select(SELECT_ADMIN)
        .eq('estado', 'pendiente').eq('asignado_a', 'admin')
        .order('fecha_creacion', { ascending: false }),
      supabase.from('comentarios').select(SELECT_ADMIN)
        .eq('estado', 'reportado')
        .order('fecha_creacion', { ascending: false }),
    ]);
    if (pendientes.error) throw pendientes.error;
    if (reportados.error) throw reportados.error;

    const comentarios = [...reportados.data, ...pendientes.data]
      .sort((a, b) => new Date(b.fecha_creacion) - new Date(a.fecha_creacion));

    res.json({ exito: true, comentarios: comentarios.map(formatearAdmin) });
  } catch (error) {
    console.error('obtenerComentariosAdmin:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al obtener comentarios.' });
  }
};

// Busca un comentario que el admin puede decidir (pendiente ya clasificado o reportado)
const obtenerComentarioRevisable = async (req, res) => {
  const { data: comentario } = await supabase.from('comentarios').select('*').eq('id', req.params.id).single();
  if (!comentario) { res.status(404).json({ exito: false, mensaje: 'Comentario no encontrado.' }); return null; }

  const revisable = comentario.estado === 'reportado'
    || (comentario.estado === 'pendiente' && comentario.motivo !== MOTIVO_CLASIFICANDO);
  if (!revisable) { res.status(400).json({ exito: false, mensaje: 'Este comentario no está pendiente de revisión.' }); return null; }
  return comentario;
};

/**
 * PUT /api/comentarios/admin/:id/publicar
 */
const publicarComoAdmin = async (req, res) => {
  try {
    const comentario = await obtenerComentarioRevisable(req, res);
    if (!comentario) return;

    const { error } = await supabase
      .from('comentarios')
      .update({
        estado: 'publicado',
        decision_humana: 'publicado',
        revisado_por: req.usuario.id,
        fecha_revision: new Date().toISOString(),
      })
      .eq('id', comentario.id);
    if (error) throw error;

    res.json({ exito: true, mensaje: 'Comentario publicado.' });
  } catch (error) {
    console.error('publicarComoAdmin:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al publicar el comentario.' });
  }
};

/**
 * PUT /api/comentarios/admin/:id/eliminar  { motivo }
 * "Eliminar" = estado rechazado. La fila se conserva para auditoría y para el CSV.
 */
const eliminarComentario = async (req, res) => {
  try {
    const { motivo } = req.body;
    if (!MOTIVOS_RECHAZO_ADMIN.includes(motivo)) {
      return res.status(400).json({ exito: false, mensaje: 'Elige un motivo de la lista.' });
    }

    const comentario = await obtenerComentarioRevisable(req, res);
    if (!comentario) return;

    const { error } = await supabase
      .from('comentarios')
      .update({
        estado: 'rechazado',
        decision_humana: 'rechazado',
        motivo_rechazo: motivo,
        revisado_por: req.usuario.id,
        fecha_revision: new Date().toISOString(),
      })
      .eq('id', comentario.id);
    if (error) throw error;

    res.json({ exito: true, mensaje: 'Comentario eliminado.' });
  } catch (error) {
    console.error('eliminarComentario:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al eliminar el comentario.' });
  }
};

/**
 * POST /api/comentarios/admin/:id/reintentar
 * Vuelve a llamar al modelo para un comentario "Sin clasificar" y aplica la tabla.
 * Espera la respuesta (hasta 45 s) para que el admin vea el resultado.
 */
const reintentarClasificacion = async (req, res) => {
  try {
    const { data: comentario } = await supabase.from('comentarios').select('estado, motivo').eq('id', req.params.id).single();
    if (!comentario) return res.status(404).json({ exito: false, mensaje: 'Comentario no encontrado.' });
    if (comentario.estado !== 'pendiente' || comentario.motivo !== MOTIVO_SIN_CLASIFICAR) {
      return res.status(400).json({ exito: false, mensaje: 'Solo se puede reintentar un comentario sin clasificar.' });
    }

    const actualizado = await procesarClasificacion(req.params.id, MOTIVO_SIN_CLASIFICAR);
    if (!actualizado) return res.status(409).json({ exito: false, mensaje: 'El comentario cambió mientras se reintentaba.' });

    const sigueSinClasificar = actualizado.motivo === MOTIVO_SIN_CLASIFICAR;
    res.json({
      exito: true,
      mensaje: sigueSinClasificar ? 'El modelo sigue sin responder. Inténtalo más tarde.' : `Clasificado: ${actualizado.motivo}.`,
    });
  } catch (error) {
    console.error('reintentarClasificacion:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al reintentar la clasificación.' });
  }
};

// Escapa un valor para CSV (comillas dobles y separadores)
const celdaCSV = (valor) => {
  if (valor === null || valor === undefined) return '';
  const texto = String(valor);
  return /[",\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
};

/**
 * GET /api/comentarios/admin/exportar
 * CSV para evaluar el modelo con reseñas reales:
 * texto, estrellas, categoria, prob_negativa, decision_humana, reportado_por_dueno
 */
const exportarCSV = async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('comentarios')
      .select('texto, estrellas, categoria, prob_negativa, decision_humana, fecha_reporte')
      .order('fecha_creacion', { ascending: true });
    if (error) throw error;

    const encabezado = 'texto,estrellas,categoria,prob_negativa,decision_humana,reportado_por_dueno';
    const filas = data.map(c => [
      c.texto, c.estrellas, c.categoria, c.prob_negativa, c.decision_humana, c.fecha_reporte ? 'si' : 'no',
    ].map(celdaCSV).join(','));

    // BOM para que Excel respete tildes y eñes
    const csv = '﻿' + [encabezado, ...filas].join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="comentarios_evaluacion.csv"');
    res.send(csv);
  } catch (error) {
    console.error('exportarCSV:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al exportar el CSV.' });
  }
};

// ============================================
// NOTIFICACIONES (dueño y admin)
// ============================================

/**
 * GET /api/comentarios/notificaciones
 * Notificaciones NO leídas del usuario logueado.
 */
const obtenerMisNotificaciones = async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('notificaciones')
      .select('id, tipo, leida, fecha_creacion, comentario:comentario_id(id, texto, estrellas)')
      .eq('destinatario_id', req.usuario.id)
      .eq('leida', false)
      .order('fecha_creacion', { ascending: false })
      .limit(50);
    if (error) throw error;

    res.json({
      exito: true,
      notificaciones: data.map(n => ({
        id: n.id,
        tipo: n.tipo,
        fecha: n.fecha_creacion,
        comentario: n.comentario ? { id: n.comentario.id, texto: n.comentario.texto, estrellas: n.comentario.estrellas } : null,
      })),
    });
  } catch (error) {
    console.error('obtenerMisNotificaciones:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al obtener notificaciones.' });
  }
};

/**
 * PUT /api/comentarios/notificaciones/:id/leida
 * Marca UNA notificación como leída (solo si es del usuario logueado).
 */
const marcarNotificacionLeida = async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('notificaciones')
      .update({ leida: true })
      .eq('id', req.params.id)
      .eq('destinatario_id', req.usuario.id)
      .select('id');
    if (error) throw error;
    if (!data || data.length === 0) return res.status(404).json({ exito: false, mensaje: 'Notificación no encontrada.' });

    res.json({ exito: true });
  } catch (error) {
    console.error('marcarNotificacionLeida:', error);
    res.status(500).json({ exito: false, mensaje: 'Error al marcar la notificación.' });
  }
};

module.exports = {
  obtenerComentariosPublicos,
  crearComentario,
  obtenerComentariosMiTienda,
  publicarComoDueno,
  reportarComentario,
  responderComentario,
  obtenerComentariosAdmin,
  publicarComoAdmin,
  eliminarComentario,
  reintentarClasificacion,
  exportarCSV,
  obtenerMisNotificaciones,
  marcarNotificacionLeida,
  // Exportados para pruebas
  procesarClasificacion,
  esperarClasificaciones,
  MOTIVOS_REPORTE_DUENO,
  MOTIVOS_RECHAZO_ADMIN,
};
