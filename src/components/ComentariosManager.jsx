import { useState, useEffect, useRef } from 'react'
import { comentariosAPI } from '../services/api'
import Estrellas from './Estrellas'
import { MessageSquare, CheckCircle, XCircle, Flag, Reply, Clock, Loader, Tag } from 'lucide-react'

// Lista cerrada de motivos para reportar (igual que en el backend)
const MOTIVOS_REPORTE = ['Spam', 'Ofensivo', 'Datos personales', 'No corresponde a la tienda', 'Posible reseña falsa']

const ESTADOS = {
  publicado: { label: 'Publicado', bg: '#e8f5e9', text: '#2d5a27' },
  pendiente: { label: 'Pendiente', bg: '#fff3e0', text: '#8a5300' },
  reportado: { label: 'Reportado', bg: '#f3e8ff', text: '#5b21b6' },
  rechazado: { label: 'Eliminado por el admin', bg: '#fde8e8', text: '#8b2f2f' },
}

const INTERVALO_CLASIFICANDO_MS = 8000
const DURACION_RESALTADO_MS = 4000

/**
 * Acciones disponibles para el dueño. Dependen SOLO del estado del comentario y de a
 * quién está asignado (nunca de si se abrió desde una notificación):
 *  - pendiente + asignado al dueño → Publicar y Reportar
 *  - publicado                     → Responder (si aún no respondió) y Reportar
 *  - cualquier otro caso           → sin acciones
 */
const accionesDueno = (c) => {
  const pendienteDueno = c.estado === 'pendiente' && c.asignadoA === 'dueno'
  return {
    publicar: pendienteDueno,
    reportar: pendienteDueno || c.estado === 'publicado',
    responder: c.estado === 'publicado' && !c.respuesta,
  }
}

// Texto que explica el estado, coherente con asignado_a
const explicacionEstado = (c) => {
  if (c.estado === 'pendiente') {
    if (c.asignadoA === 'dueno') return { icono: <Clock size={12} />, texto: `Revisa: tú (dueño) — ${c.motivo}` }
    if (c.asignadoA === 'admin') return { icono: <Clock size={12} />, texto: 'Revisa: administrador del marketplace' }
    return { icono: <Loader size={12} />, texto: 'Analizando el comentario...' } // aún "Clasificando"
  }
  if (c.estado === 'reportado') return { icono: <Flag size={12} />, texto: `Reportado: ${c.motivoReporte}. Revisa: administrador del marketplace` }
  if (c.estado === 'rechazado') return { icono: <XCircle size={12} />, texto: 'El administrador lo eliminó. No se muestra en tu página.' }
  return null
}

/**
 * Sección "Comentarios" del panel del dueño de la tienda.
 * - Ve todos los comentarios de SU tienda con su estado; primero los que requieren su acción.
 * - El dueño nunca borra, oculta ni edita comentarios ni estrellas.
 *
 * `resaltar`: { id, clave } — al cambiar (clic en una notificación) recarga la lista,
 * hace scroll a ese comentario y lo resalta unos segundos.
 */
export default function ComentariosManager({ color, resaltar }) {
  const [comentarios, setComentarios] = useState([])
  const [porRevisar, setPorRevisar] = useState(0)
  const [cargando, setCargando] = useState(true)
  const [mensaje, setMensaje] = useState({ text: '', type: '' })
  const [resaltadoId, setResaltadoId] = useState(null)
  const temporizadorResaltado = useRef(null)

  // Formulario abierto: { id, tipo: 'reporte' | 'respuesta' }
  const [formAbierto, setFormAbierto] = useState(null)
  const [motivo, setMotivo] = useState('')
  const [nota, setNota] = useState('')
  const [respuesta, setRespuesta] = useState('')
  const [procesando, setProcesando] = useState(false)

  // Trae todos los comentarios de la tienda del vendedor (ya ordenados por el backend)
  const cargar = async () => {
    try {
      const r = await comentariosAPI.obtenerMiTienda()
      setComentarios(r.comentarios)
      setPorRevisar(r.porRevisar)
    } catch {
      setMensaje({ text: 'Error al cargar los comentarios.', type: 'error' })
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

  // Mientras haya comentarios analizándose, recarga cada pocos segundos para mostrar el resultado
  const hayClasificando = comentarios.some(c => c.estado === 'pendiente' && !c.asignadoA)
  useEffect(() => {
    if (!hayClasificando) return
    const intervalo = setInterval(cargar, INTERVALO_CLASIFICANDO_MS)
    return () => clearInterval(intervalo)
  }, [hayClasificando])

  // Clic en una notificación: recarga, hace scroll al comentario y lo resalta
  useEffect(() => {
    if (!resaltar?.id) return
    cargar().then(() => {
      setResaltadoId(resaltar.id)
      requestAnimationFrame(() =>
        document.getElementById(`comentario-${resaltar.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
      clearTimeout(temporizadorResaltado.current)
      temporizadorResaltado.current = setTimeout(() => setResaltadoId(null), DURACION_RESALTADO_MS)
    })
  }, [resaltar])

  useEffect(() => () => clearTimeout(temporizadorResaltado.current), [])

  const flash = (text, type = 'success') => { setMensaje({ text, type }); setTimeout(() => setMensaje({ text: '', type: '' }), 3000) }

  const abrirForm = (id, tipo) => { setFormAbierto({ id, tipo }); setMotivo(''); setNota(''); setRespuesta('') }

  // Ejecuta una acción del dueño y recarga la lista
  const ejecutar = async (accion, textoExito) => {
    try {
      setProcesando(true)
      await accion()
      setFormAbierto(null)
      flash(textoExito)
      await cargar()
    } catch (err) {
      flash(err.message, 'error')
    } finally {
      setProcesando(false)
    }
  }

  const handlePublicar = (id) => ejecutar(() => comentariosAPI.publicarComoDueno(id), 'Comentario publicado.')
  const handleReportar = (id) => {
    if (!motivo) { flash('Elige un motivo.', 'error'); return }
    ejecutar(() => comentariosAPI.reportar(id, motivo, nota.trim()), 'Comentario reportado al administrador.')
  }
  const handleResponder = (id) => {
    if (!respuesta.trim()) { flash('Escribe una respuesta.', 'error'); return }
    ejecutar(() => comentariosAPI.responder(id, respuesta.trim()), 'Respuesta publicada.')
  }

  const btn = (bg, fg) => ({ background: bg, color: fg, border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' })

  return (
    <div id="comentarios-tienda">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
        <h3 style={{ fontSize: '14px', color: '#3a1a1a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <MessageSquare size={16} color={color} /> Comentarios
        </h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: '#9a7a7a' }}>
          <span>{comentarios.length} en total</span>
          <span style={{ background: porRevisar > 0 ? '#fff3e0' : '#f5f5f5', color: porRevisar > 0 ? '#8a5300' : '#999', border: `1px solid ${porRevisar > 0 ? '#f5c77e' : '#e0e0e0'}`, borderRadius: '10px', padding: '2px 10px', fontWeight: '700' }}>
            {porRevisar} por revisar
          </span>
        </div>
      </div>

      {mensaje.text && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderRadius: '10px', padding: '8px 12px', marginBottom: '12px', fontSize: '12px',
          background: mensaje.type === 'error' ? '#fde8e8' : '#e8f5e9', color: mensaje.type === 'error' ? '#8b2f2f' : '#2d5a27' }}>
          {mensaje.type === 'error' ? <XCircle size={14} /> : <CheckCircle size={14} />} {mensaje.text}
        </div>
      )}

      {cargando && comentarios.length === 0 ? (
        <p style={{ fontSize: '13px', color: '#9a7a7a', textAlign: 'center' }}>Cargando comentarios...</p>
      ) : comentarios.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px 0', color: '#c4a499', fontSize: '13px' }}>
          <MessageSquare size={28} style={{ marginBottom: '8px', opacity: 0.4 }} />
          <p style={{ margin: 0 }}>Tu tienda aún no tiene comentarios.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {comentarios.map(c => {
            const est = ESTADOS[c.estado] || ESTADOS.pendiente
            const acciones = accionesDueno(c)
            const requiereAccion = acciones.publicar
            const explicacion = explicacionEstado(c)
            const form = formAbierto?.id === c.id ? formAbierto.tipo : null
            const resaltado = resaltadoId === c.id

            return (
              <div key={c.id} id={`comentario-${c.id}`} style={{
                border: `1px solid ${resaltado ? color : requiereAccion ? '#f5c77e' : '#e8d5cc'}`,
                borderRadius: '10px', padding: '12px',
                background: requiereAccion ? '#fffaf2' : '#fff',
                boxShadow: resaltado ? `0 0 0 3px ${color}55` : 'none',
                transition: 'box-shadow 0.3s, border-color 0.3s',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ fontSize: '13px', color: '#3a1a1a' }}>{c.nombre}</strong>
                    <Estrellas valor={c.estrellas} />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '10px', fontWeight: '700', background: est.bg, color: est.text, borderRadius: '4px', padding: '2px 8px' }}>{est.label}</span>
                    <span style={{ fontSize: '11px', color: '#9a7a7a' }}>{new Date(c.fecha).toLocaleDateString('es-PE')}</span>
                  </div>
                </div>

                {c.producto && (
                  <div style={{ marginTop: '4px', fontSize: '11px', color, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Tag size={11} /> {c.producto.nombre}
                  </div>
                )}

                <p style={{ fontSize: '13px', color: '#4a3a3a', margin: '6px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.texto}</p>

                {explicacion && (
                  <div style={{ fontSize: '11px', color: est.text, display: 'flex', alignItems: 'center', gap: '4px', fontWeight: requiereAccion ? '700' : '400' }}>
                    {explicacion.icono} {explicacion.texto}
                  </div>
                )}

                {c.respuesta && (
                  <div style={{ marginTop: '6px', background: '#fdf8f5', borderLeft: `3px solid ${color}`, borderRadius: '6px', padding: '6px 10px', fontSize: '12px', color: '#4a3a3a' }}>
                    <strong style={{ color }}>Tu respuesta:</strong> {c.respuesta}
                  </div>
                )}

                {/* Acciones (siempre visibles según el estado) */}
                {(acciones.publicar || acciones.reportar || acciones.responder) && !form && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                    {acciones.publicar && (
                      <button onClick={() => handlePublicar(c.id)} disabled={procesando} style={btn('#e8f5e9', '#2d5a27')}>
                        <CheckCircle size={12} /> Publicar
                      </button>
                    )}
                    {acciones.responder && (
                      <button onClick={() => abrirForm(c.id, 'respuesta')} style={btn('#f0f4ff', '#1e3a8a')}>
                        <Reply size={12} /> Responder
                      </button>
                    )}
                    {acciones.reportar && (
                      <button onClick={() => abrirForm(c.id, 'reporte')} style={btn('#f3e8ff', '#5b21b6')}>
                        <Flag size={12} /> Reportar al administrador
                      </button>
                    )}
                  </div>
                )}

                {/* Formulario de reporte */}
                {form === 'reporte' && (
                  <div style={{ marginTop: '8px', background: '#faf7ff', borderRadius: '8px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <select value={motivo} onChange={e => setMotivo(e.target.value)} style={{ padding: '6px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '12px' }}>
                      <option value="">Elige un motivo...</option>
                      {MOTIVOS_REPORTE.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <textarea value={nota} onChange={e => setNota(e.target.value)} maxLength={500} rows={2} placeholder="Comentario para el administrador (opcional)"
                      style={{ padding: '6px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '12px', fontFamily: 'inherit', resize: 'vertical' }} />
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button onClick={() => handleReportar(c.id)} disabled={procesando} style={btn('#5b21b6', '#fff')}>Enviar reporte</button>
                      <button onClick={() => setFormAbierto(null)} style={btn('#f5f5f5', '#666')}>Cancelar</button>
                    </div>
                  </div>
                )}

                {/* Formulario de respuesta */}
                {form === 'respuesta' && (
                  <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <textarea value={respuesta} onChange={e => setRespuesta(e.target.value)} maxLength={1000} rows={2} placeholder="Tu respuesta pública (solo puedes responder una vez)"
                      style={{ padding: '6px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '12px', fontFamily: 'inherit', resize: 'vertical' }} />
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button onClick={() => handleResponder(c.id)} disabled={procesando} style={btn(color, '#fff')}>Publicar respuesta</button>
                      <button onClick={() => setFormAbierto(null)} style={btn('#f5f5f5', '#666')}>Cancelar</button>
                    </div>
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
