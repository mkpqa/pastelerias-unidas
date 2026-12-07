import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import useAuthStore from '../context/useAuthStore'
import { comentariosAPI } from '../services/api'
import Estrellas from './Estrellas'
import { MessageSquare, CheckCircle, XCircle, Store, Tag } from 'lucide-react'

const MAX_TEXTO = 2000

const formatearFecha = (iso) =>
  new Date(iso).toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' })

/**
 * Sección pública "Comentarios" al final de la página de cada tienda.
 * - Resumen: promedio y cantidad de comentarios PUBLICADOS.
 * - Lista de publicados (más reciente primero) con "ver más" y la respuesta del dueño.
 * - Formulario para clientes con sesión: pueden comentar varias veces y, opcionalmente,
 *   elegir un producto de la tienda (no hace falta haberlo comprado).
 * El cliente nunca ve la categoría ni la probabilidad del modelo.
 */
export default function ComentariosTienda({ tiendaId, productos = [], color = '#8b2f5f' }) {
  const { usuario, estaLogueado } = useAuthStore()

  const [resumen, setResumen] = useState({ promedio: 0, cantidad: 0 })
  const [comentarios, setComentarios] = useState([])
  const [pagina, setPagina] = useState(1)
  const [hayMas, setHayMas] = useState(false)
  const [cargando, setCargando] = useState(true)

  const [estrellas, setEstrellas] = useState(0)
  const [productoId, setProductoId] = useState('')
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [mensaje, setMensaje] = useState({ text: '', type: '' })

  const esCliente = usuario?.rol === 'cliente'

  // Carga la primera página de comentarios publicados al cambiar de tienda
  useEffect(() => {
    if (!tiendaId) return
    cargarPagina(1)
  }, [tiendaId])

  // Trae una página de comentarios; la página 1 reemplaza la lista, las siguientes se agregan
  const cargarPagina = async (numero) => {
    try {
      setCargando(true)
      const r = await comentariosAPI.obtenerPublicos(tiendaId, numero)
      setResumen(r.resumen)
      setComentarios(prev => numero === 1 ? r.comentarios : [...prev, ...r.comentarios])
      setHayMas(r.hayMas)
      setPagina(numero)
    } catch {
      setMensaje({ text: 'No se pudieron cargar los comentarios.', type: 'error' })
    } finally {
      setCargando(false)
    }
  }

  // Envía el comentario; el backend responde de inmediato y lo clasifica en segundo plano
  const handleEnviar = async (e) => {
    e.preventDefault()
    if (estrellas < 1) { setMensaje({ text: 'Elige de 1 a 5 estrellas.', type: 'error' }); return }
    if (!texto.trim()) { setMensaje({ text: 'Escribe tu comentario.', type: 'error' }); return }

    try {
      setEnviando(true)
      const r = await comentariosAPI.crear({ tiendaId, estrellas, texto: texto.trim(), productoId: productoId || null })
      setMensaje({ text: r.mensaje, type: 'success' })
      setEstrellas(0)
      setTexto('')
      setProductoId('')
    } catch (err) {
      setMensaje({ text: err.message, type: 'error' })
    } finally {
      setEnviando(false)
    }
  }

  const tarjeta = { background: '#fff', borderRadius: '14px', border: '1px solid #e8d5cc', padding: '20px' }

  return (
    <section style={{ maxWidth: '1000px', margin: '32px auto 0', padding: '0 1rem' }}>
      <div style={tarjeta}>
        {/* Encabezado + resumen */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
          <h2 style={{ fontSize: '18px', color: '#3a1a1a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <MessageSquare size={20} color={color} /> Comentarios
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#5a4a4a' }}>
            <span style={{ fontSize: '22px', fontWeight: '700', color }}>{resumen.cantidad ? resumen.promedio.toFixed(1) : '—'}</span>
            <Estrellas valor={resumen.promedio} tamano={16} />
            <span style={{ color: '#9a7a7a' }}>({resumen.cantidad} comentario{resumen.cantidad !== 1 ? 's' : ''})</span>
          </div>
        </div>

        {/* Mensaje (gracias / error) */}
        {mensaje.text && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderRadius: '10px', padding: '10px 12px', marginBottom: '14px', fontSize: '13px',
            background: mensaje.type === 'error' ? '#fde8e8' : '#e8f5e9', color: mensaje.type === 'error' ? '#8b2f2f' : '#2d5a27',
            border: `1px solid ${mensaje.type === 'error' ? '#e8a0a0' : '#a8d5a2'}` }}>
            {mensaje.type === 'error' ? <XCircle size={16} /> : <CheckCircle size={16} />} {mensaje.text}
          </div>
        )}

        {/* Formulario o aviso según el usuario */}
        {!estaLogueado() ? (
          <div style={{ background: '#fdf8f5', borderRadius: '10px', padding: '12px', fontSize: '13px', color: '#5a4a4a', marginBottom: '16px', textAlign: 'center' }}>
            <Link to="/auth" style={{ color, fontWeight: '600' }}>Inicia sesión para comentar</Link>
          </div>
        ) : esCliente ? (
          <form onSubmit={handleEnviar} style={{ background: '#fdf8f5', borderRadius: '10px', padding: '14px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', fontSize: '13px', color: '#3a1a1a' }}>
              Tu calificación: <Estrellas valor={estrellas} onCambiar={setEstrellas} tamano={22} />
            </div>
            {productos.length > 0 && (
              <select value={productoId} onChange={e => setProductoId(e.target.value)}
                style={{ width: '100%', boxSizing: 'border-box', marginBottom: '8px', borderRadius: '8px', border: '1px solid #e8d5cc', padding: '8px', fontSize: '13px', background: '#fff', color: '#3a1a1a' }}>
                <option value="">Sobre la tienda en general (opcional: elige un producto)</option>
                {productos.map(p => <option key={p._id} value={p._id}>{p.nombre}</option>)}
              </select>
            )}
            <textarea value={texto} onChange={e => setTexto(e.target.value)} maxLength={MAX_TEXTO} rows={3}
              placeholder="Cuéntanos tu experiencia con esta pastelería..."
              style={{ width: '100%', boxSizing: 'border-box', borderRadius: '8px', border: '1px solid #e8d5cc', padding: '10px', fontSize: '13px', fontFamily: 'inherit', resize: 'vertical' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
              <span style={{ fontSize: '11px', color: '#9a7a7a' }}>{texto.length}/{MAX_TEXTO}</span>
              <button type="submit" disabled={enviando}
                style={{ background: color, color: '#fff', border: 'none', borderRadius: '8px', padding: '8px 18px', fontSize: '13px', fontWeight: '600', cursor: enviando ? 'wait' : 'pointer', opacity: enviando ? 0.7 : 1 }}>
                {enviando ? 'Enviando...' : 'Publicar comentario'}
              </button>
            </div>
          </form>
        ) : null}

        {/* Lista de comentarios publicados */}
        {comentarios.length === 0 && !cargando ? (
          <p style={{ textAlign: 'center', color: '#c4a499', fontSize: '13px', margin: '16px 0' }}>Aún no hay comentarios.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {comentarios.map(c => (
              <article key={c.id} style={{ borderBottom: '1px solid #f3e9e4', paddingBottom: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ fontSize: '13px', color: '#3a1a1a' }}>{c.nombre}</strong>
                    <Estrellas valor={c.estrellas} />
                  </div>
                  <span style={{ fontSize: '11px', color: '#9a7a7a' }}>{formatearFecha(c.fecha)}</span>
                </div>
                {c.producto && (
                  <div style={{ marginTop: '4px', fontSize: '11px', color, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <Tag size={11} /> {c.producto.nombre}
                  </div>
                )}
                <p style={{ fontSize: '13px', color: '#4a3a3a', margin: '6px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.texto}</p>
                {c.respuesta && (
                  <div style={{ marginTop: '8px', marginLeft: '16px', background: '#fdf8f5', borderLeft: `3px solid ${color}`, borderRadius: '6px', padding: '8px 10px' }}>
                    <div style={{ fontSize: '11px', fontWeight: '700', color, display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Store size={12} /> Respuesta de la tienda
                    </div>
                    <p style={{ fontSize: '12px', color: '#4a3a3a', margin: '4px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.respuesta}</p>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}

        {hayMas && (
          <button onClick={() => cargarPagina(pagina + 1)} disabled={cargando}
            style={{ display: 'block', margin: '14px auto 0', background: 'none', border: `1px solid ${color}`, color, borderRadius: '8px', padding: '8px 18px', fontSize: '13px', cursor: 'pointer' }}>
            {cargando ? 'Cargando...' : 'Ver más'}
          </button>
        )}
      </div>
    </section>
  )
}
