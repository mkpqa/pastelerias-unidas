import { useState, useEffect, useRef } from 'react'
import { comentariosAPI } from '../services/api'
import Estrellas from './Estrellas'
import { CheckCircle, Trash2, RefreshCw, Download, Flag, Bot, Tag } from 'lucide-react'

// Lista cerrada de motivos para eliminar (igual que en el backend). No incluye "es negativo".
const MOTIVOS_RECHAZO = ['Spam', 'Ofensivo', 'Datos personales', 'No corresponde a la tienda', 'Reseña falsa']

const CATEGORIAS = {
  negativo: { bg: '#fde8e8', text: '#8b2f2f' },
  dudoso:   { bg: '#fff3e0', text: '#8a5300' },
  positivo: { bg: '#e8f5e9', text: '#2d5a27' },
}

const DURACION_RESALTADO_MS = 4000

/**
 * Acciones disponibles para el admin. Dependen SOLO del estado y de a quién está asignado:
 *  - pendiente asignado al admin, o reportado → Publicar y Eliminar
 *  - además, si está "Sin clasificar"           → Reintentar clasificación
 */
const accionesAdmin = (c) => {
  const revisable = (c.estado === 'pendiente' && c.asignadoA === 'admin') || c.estado === 'reportado'
  return {
    publicar: revisable,
    eliminar: revisable,
    reintentar: c.estado === 'pendiente' && c.motivo === 'Sin clasificar',
  }
}

/**
 * Pestaña "Comentarios" del panel del admin.
 * - Lista los pendientes asignados al admin y los reportados por dueños, de todas las tiendas.
 * - Acciones: "Publicar" o "Eliminar" (con motivo de lista cerrada → estado rechazado).
 * - "Reintentar clasificación" en los "Sin clasificar" y "Exportar CSV".
 *
 * `resaltar`: { id, clave } — al cambiar (clic en una notificación) recarga, hace scroll a ese
 * comentario y lo resalta unos segundos. `onCargado(n)`: informa cuántos hay por revisar.
 */
export default function ComentariosAdmin({ resaltar, onCargado, flash }) {
  const [comentarios, setComentarios] = useState([])
  const [cargando, setCargando] = useState(true)
  const [eliminando, setEliminando] = useState(null) // id del comentario con el formulario de eliminar abierto
  const [motivo, setMotivo] = useState('')
  const [procesando, setProcesando] = useState(null) // id en proceso
  const [resaltadoId, setResaltadoId] = useState(null)
  const temporizadorResaltado = useRef(null)

  // Trae la cola de revisión (el backend aplica antes el escalado de 3 días)
  const cargar = async () => {
    try {
      const r = await comentariosAPI.obtenerParaAdmin()
      setComentarios(r.comentarios)
      onCargado?.(r.comentarios.length)
    } catch (err) {
      flash(err.message, 'error')
    } finally {
      setCargando(false)
    }
  }

  // Carga inicial y recarga al volver a la pestaña del navegador
  useEffect(() => {
    cargar()
    const alEnfocar = () => cargar()
    window.addEventListener('focus', alEnfocar)
    return () => window.removeEventListener('focus', alEnfocar)
  }, [])

  // Clic en una notificación: recarga, hace scroll al comentario y lo resalta
  useEffect(() => {
    if (!resaltar?.id) return
    cargar().then(() => {
      setResaltadoId(resaltar.id)
      requestAnimationFrame(() =>
        document.getElementById(`comentario-admin-${resaltar.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
      clearTimeout(temporizadorResaltado.current)
      temporizadorResaltado.current = setTimeout(() => setResaltadoId(null), DURACION_RESALTADO_MS)
    })
  }, [resaltar])

  useEffect(() => () => clearTimeout(temporizadorResaltado.current), [])

  // Ejecuta una acción sobre un comentario y recarga la cola
  const ejecutar = async (id, accion) => {
    try {
      setProcesando(id)
      const r = await accion()
      setEliminando(null)
      flash(r?.mensaje || 'Listo')
      await cargar()
    } catch (err) {
      flash(err.message, 'error')
    } finally {
      setProcesando(null)
    }
  }

  const handleEliminar = (id) => {
    if (!motivo) { flash('Elige un motivo.', 'error'); return }
    ejecutar(id, () => comentariosAPI.eliminar(id, motivo))
  }

  const handleExportar = async () => {
    try { await comentariosAPI.descargarCSV() } catch (err) { flash(err.message, 'error') }
  }

  const btn = (bg, fg) => ({ background: bg, color: fg, border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' })

  return (
    <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e0e0e0', padding: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', gap: '12px', flexWrap: 'wrap' }}>
        <p style={{ fontSize: '12px', color: '#888', margin: 0 }}>
          Comentarios por revisar de todas las tiendas. La moderación no oculta críticas: elimina solo spam, contenido ofensivo, datos personales o reseñas falsas.
        </p>
        <button onClick={handleExportar} style={btn('#1a1a2e', '#fff')}><Download size={13} /> Exportar CSV</button>
      </div>

      {cargando && comentarios.length === 0 ? (
        <p style={{ fontSize: '13px', color: '#888', textAlign: 'center' }}>Cargando...</p>
      ) : comentarios.length === 0 ? (
        <p style={{ fontSize: '13px', color: '#aaa', textAlign: 'center', padding: '20px 0' }}>No hay comentarios por revisar.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {comentarios.map(c => {
            const cat = CATEGORIAS[c.categoria]
            const acciones = accionesAdmin(c)
            const resaltado = resaltadoId === c.id
            return (
              <div key={c.id} id={`comentario-admin-${c.id}`} style={{
                border: `1px solid ${resaltado ? '#1a1a2e' : c.estado === 'reportado' ? '#c4b5fd' : '#e0e0e0'}`,
                borderRadius: '10px', padding: '12px',
                boxShadow: resaltado ? '0 0 0 3px rgba(26,26,46,0.25)' : 'none',
                transition: 'box-shadow 0.3s, border-color 0.3s',
              }}>
                {/* Cabecera: tienda, estrellas, fecha */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '13px', color: '#1a1a2e' }}>{c.tienda?.nombre || 'Tienda'}</strong>
                    <Estrellas valor={c.estrellas} />
                    <span style={{ fontSize: '11px', color: '#888' }}>por {c.nombre}</span>
                    {c.producto && (
                      <span style={{ fontSize: '11px', color: '#334', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <Tag size={11} /> {c.producto.nombre}
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: '11px', color: '#888' }}>{new Date(c.fecha).toLocaleString('es-PE')}</span>
                </div>

                <p style={{ fontSize: '13px', color: '#333', margin: '6px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.texto}</p>

                {/* Datos del modelo y motivo */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '11px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#555' }}><Bot size={12} /> Modelo:</span>
                  {cat ? (
                    <span style={{ background: cat.bg, color: cat.text, borderRadius: '4px', padding: '2px 8px', fontWeight: '700' }}>
                      {c.categoria} · {(c.probNegativa * 100).toFixed(1)}% negativa
                    </span>
                  ) : <span style={{ color: '#999' }}>sin clasificar</span>}
                  <span style={{ color: '#8a5300' }}>Motivo: {c.motivo}</span>
                  <span style={{ color: '#334', fontWeight: '700' }}>· Revisa: administrador del marketplace</span>
                </div>

                {c.estado === 'reportado' && (
                  <div style={{ marginTop: '6px', background: '#faf7ff', borderRadius: '6px', padding: '6px 10px', fontSize: '12px', color: '#5b21b6' }}>
                    <Flag size={12} style={{ verticalAlign: '-2px' }} /> Reportado por el dueño: <strong>{c.motivoReporte}</strong>
                    {c.comentarioReporte && <> — “{c.comentarioReporte}”</>}
                  </div>
                )}

                {/* Acciones */}
                {eliminando === c.id ? (
                  <div style={{ marginTop: '8px', display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <select value={motivo} onChange={e => setMotivo(e.target.value)} style={{ padding: '6px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '12px' }}>
                      <option value="">Motivo de eliminación...</option>
                      {MOTIVOS_RECHAZO.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <button onClick={() => handleEliminar(c.id)} disabled={procesando === c.id} style={btn('#c00', '#fff')}>Confirmar eliminación</button>
                    <button onClick={() => setEliminando(null)} style={btn('#f5f5f5', '#666')}>Cancelar</button>
                  </div>
                ) : (
                  <div style={{ marginTop: '8px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {acciones.publicar && (
                      <button onClick={() => ejecutar(c.id, () => comentariosAPI.publicarComoAdmin(c.id))} disabled={procesando === c.id} style={btn('#e8f5e9', '#2d5a27')}>
                        <CheckCircle size={12} /> Publicar
                      </button>
                    )}
                    {acciones.eliminar && (
                      <button onClick={() => { setEliminando(c.id); setMotivo('') }} style={btn('#fde8e8', '#c00')}>
                        <Trash2 size={12} /> Eliminar
                      </button>
                    )}
                    {acciones.reintentar && (
                      <button onClick={() => ejecutar(c.id, () => comentariosAPI.reintentar(c.id))} disabled={procesando === c.id} style={btn('#eef', '#334')}>
                        <RefreshCw size={12} /> {procesando === c.id ? 'Clasificando (puede tardar ~40 s)...' : 'Reintentar clasificación'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
