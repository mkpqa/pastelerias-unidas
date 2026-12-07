const express = require('express');
const router = express.Router();
const { protegerRuta, autorizarRoles } = require('../middlewares/auth');
const {
  obtenerComentariosPublicos,
  obtenerMiEstadoComentario,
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
} = require('../controllers/comentario.controller');

// ─────────────────────────────────────────────
// Ruta PÚBLICA: comentarios publicados de una tienda (sin login)
// ─────────────────────────────────────────────
router.get('/tienda/:tiendaId', obtenerComentariosPublicos);

// Todas las demás rutas requieren estar logueado
router.use(protegerRuta);

// Rutas para CLIENTES
router.get('/tienda/:tiendaId/mio', autorizarRoles('cliente'), obtenerMiEstadoComentario);
router.post('/', autorizarRoles('cliente'), crearComentario);

// Notificaciones (dueño y admin) — IMPORTANTE: antes de /:id
router.get('/notificaciones', autorizarRoles('vendedor', 'admin'), obtenerMisNotificaciones);
router.put('/notificaciones/:id/leida', autorizarRoles('vendedor', 'admin'), marcarNotificacionLeida);

// Rutas para el ADMIN — IMPORTANTE: antes de /:id
router.get('/admin', autorizarRoles('admin'), obtenerComentariosAdmin);
router.get('/admin/exportar', autorizarRoles('admin'), exportarCSV);
router.put('/admin/:id/publicar', autorizarRoles('admin'), publicarComoAdmin);
router.put('/admin/:id/eliminar', autorizarRoles('admin'), eliminarComentario);
router.post('/admin/:id/reintentar', autorizarRoles('admin'), reintentarClasificacion);

// Rutas para el DUEÑO de la tienda (vendedor)
router.get('/mi-tienda', autorizarRoles('vendedor'), obtenerComentariosMiTienda);
router.put('/:id/publicar', autorizarRoles('vendedor'), publicarComoDueno);
router.put('/:id/reportar', autorizarRoles('vendedor'), reportarComentario);
router.put('/:id/responder', autorizarRoles('vendedor'), responderComentario);

module.exports = router;
