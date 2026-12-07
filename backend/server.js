const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

// ============================================
// Cargar variables de entorno
// ============================================
dotenv.config();

// ============================================
// Inicializar Express
// ============================================
const app = express();

// ============================================
// Middlewares Globales
// ============================================

// Habilitar CORS para que el frontend (Vite en :5173) se comunique con el backend
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  process.env.FRONTEND_URL,
].filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    // Permitir peticiones sin origin (Postman, curl, apps móviles)
    if (!origin) return callback(null, true);

    // Permitir orígenes en la lista blanca
    if (allowedOrigins.includes(origin)) return callback(null, true);

    // Permitir cualquier subdominio de vercel.app (previews de PR también)
    if (origin.endsWith('.vercel.app')) return callback(null, true);

    // En desarrollo, permitir todo
    if (process.env.NODE_ENV !== 'production') return callback(null, true);

    // En producción, bloquear orígenes no listados
    callback(new Error(`CORS bloqueado para el origen: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

// Responder a preflight OPTIONS para TODAS las rutas
app.options('*', cors(corsOptions));
app.use(cors(corsOptions));

// Parsear JSON en el body de las peticiones
app.use(express.json());

// Parsear datos de formularios URL-encoded
app.use(express.urlencoded({ extended: true }));

// Servir archivos estáticos (imágenes subidas)
const path = require('path');
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ============================================
// Ruta de prueba / Health Check
// ============================================
app.get('/api', (req, res) => {
  res.json({
    mensaje: '🍰 API de Pastelerías Unidas funcionando correctamente',
    version: '1.0.1',
    estado_deploy: 'ACTUALIZADO - Render está haciendo auto-deploy',
    timestamp: new Date().toISOString(),
  });
});

// ============================================
// Rutas de la API
// ============================================
app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/tiendas', require('./routes/tienda.routes'));
app.use('/api/productos', require('./routes/producto.routes'));
app.use('/api/admin', require('./routes/admin.routes'));
app.use('/api/pedidos', require('./routes/pedido.routes'));
app.use('/api/comentarios', require('./routes/comentario.routes'));

// ============================================
// Middleware de manejo de errores global
// ============================================
app.use((err, req, res, next) => {
  console.error('💥 Error:', err.stack);

  res.status(err.statusCode || 500).json({
    exito: false,
    mensaje: err.message || 'Error interno del servidor',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
});

// ============================================
// Iniciar Servidor
// ============================================
const PORT = process.env.PORT || 5000;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n🚀 Servidor corriendo en puerto ${PORT}`);
    console.log(`🌍 Entorno: ${process.env.NODE_ENV}`);
    console.log(`📡 API disponible en: http://localhost:${PORT}/api\n`);
  });
}

module.exports = app;