'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Mic, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

/*
 * Textarea con dictado por voz (Web Speech API). Portado de cheer-metrics, incluye:
 *  - resultIndex en onresult: evita textos duplicados con micrófonos externos.
 *  - shouldListenRef: la grabación sigue activa entre frases y durante guardados;
 *    solo se detiene por clic del usuario, error fatal o desmontaje.
 * Soportado en Chrome/Edge. En navegadores sin soporte se muestra un textarea normal.
 */

interface SpeechRecognitionErrorEvent {
  error: string
  message: string
}
interface SpeechRecognitionAlternative {
  transcript: string
}
interface SpeechRecognitionResult {
  [index: number]: SpeechRecognitionAlternative
  isFinal: boolean
}
interface SpeechRecognitionResultList {
  [index: number]: SpeechRecognitionResult
  length: number
}
interface SpeechRecognitionEvent {
  results: SpeechRecognitionResultList
  resultIndex: number
}
interface SpeechRecognitionInstance {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: SpeechRecognitionEvent) => void) | null
  onend: (() => void) | null
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null
  start(): void
  stop(): void
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance
type AnyWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor
  webkitSpeechRecognition?: SpeechRecognitionConstructor
}

function getSpeechAPI() {
  const w = window as AnyWindow
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}
function getSpeechSupport() { return !!getSpeechAPI() }
function getServerSpeechSupport() { return false }
function noopSubscribe() { return () => {} }

// Errores que indican un problema real: se detiene la grabación y se avisa.
// no-speech y aborted son transitorios: onend reinicia la sesión.
const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network'])

const ERROR_MSGS: Record<string, string> = {
  'network':             'Error de red: no se puede conectar con el servicio de voz.',
  'not-allowed':         'Permiso de micrófono denegado.',
  'service-not-allowed': 'El servicio de voz no está disponible en este navegador.',
  'audio-capture':       'No se encontró micrófono.',
}

interface VoiceTextareaProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  rows?: number
  className?: string
  disabled?: boolean
  readOnly?: boolean
  lang?: string
}

export function VoiceTextarea({
  value,
  onChange,
  placeholder,
  rows = 4,
  className,
  disabled,
  readOnly,
  lang = 'es-ES',
}: VoiceTextareaProps) {
  const isSupported = useSyncExternalStore(noopSubscribe, getSpeechSupport, getServerSpeechSupport)
  const [isListening, setIsListening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const recognitionRef  = useRef<SpeechRecognitionInstance | null>(null)
  // Intención del usuario: true = seguir grabando; false = clic en detener (o error)
  const shouldListenRef = useRef(false)
  // Siempre el valor y el callback más recientes: si el usuario escribe a mano
  // mientras dicta, la siguiente frase se agrega a su texto en vez de pisarlo.
  const valueRef    = useRef(value)
  const onChangeRef = useRef(onChange)
  valueRef.current    = value
  onChangeRef.current = onChange

  // Al desmontar: detener cualquier sesión en curso sin avisar
  useEffect(() => {
    return () => {
      shouldListenRef.current = false
      recognitionRef.current?.stop()
    }
  }, [])

  const stopListening = () => {
    shouldListenRef.current = false
    recognitionRef.current?.stop()
    recognitionRef.current = null
    setIsListening(false)
  }

  const startListening = () => {
    const SpeechRecognitionAPI = getSpeechAPI()
    if (!SpeechRecognitionAPI) return

    shouldListenRef.current = true
    setError(null)

    const startSession = () => {
      if (!shouldListenRef.current) return

      const recognition = new SpeechRecognitionAPI()
      recognition.lang = lang
      recognition.continuous = false
      recognition.interimResults = false

      recognition.onresult = (event) => {
        // Empezar en resultIndex: los micrófonos externos pueden disparar onresult
        // varias veces antes de onend, cada vez con la lista acumulada completa;
        // iterar desde 0 duplicaría el texto.
        const parts: string[] = []
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) parts.push(event.results[i][0].transcript)
        }
        const newPart = parts.join(' ').trim()
        if (!newPart) return
        const base = valueRef.current.trimEnd()
        const next = base ? `${base} ${newPart}` : newPart
        valueRef.current = next
        onChangeRef.current(next)
      }

      recognition.onend = () => {
        recognitionRef.current = null
        if (shouldListenRef.current) {
          // Reinicio automático tras cada frase: el usuario sigue en modo dictado.
          // La pausa de 150 ms evita bucles de reinicio ante errores consecutivos.
          setTimeout(() => {
            if (shouldListenRef.current) startSession()
          }, 150)
        } else {
          setIsListening(false)
        }
      }

      recognition.onerror = (event) => {
        if (FATAL_ERRORS.has(event.error)) {
          shouldListenRef.current = false
          setIsListening(false)
          setError(ERROR_MSGS[event.error] ?? `Error de reconocimiento: ${event.error}`)
        }
        // no-speech / aborted: no son fatales, onend se dispara y reinicia
      }

      recognitionRef.current = recognition
      recognition.start()
    }

    startSession()
    setIsListening(true)
  }

  const toggle = () => {
    if (isListening) stopListening()
    else startListening()
  }

  const showMic = isSupported && !disabled && !readOnly

  return (
    <div>
      <div className="relative">
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={rows}
          disabled={disabled}
          readOnly={readOnly}
          className={cn(className, showMic && 'pb-10', isListening && 'ring-2 ring-red-300 border-transparent')}
        />
        {showMic && (
          <button
            type="button"
            onClick={toggle}
            title={isListening ? 'Detener dictado' : 'Dictar con voz'}
            className={cn(
              'absolute bottom-2 right-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
              isListening
                ? 'bg-red-100 text-red-600 hover:bg-red-200'
                : 'bg-gray-100 text-gray-500 hover:bg-gray-200 hover:text-gray-700',
            )}
          >
            {isListening ? (
              <>
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
                </span>
                Grabando…
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5" />
                Dictar
              </>
            )}
          </button>
        )}
      </div>
      {error && (
        <p className="mt-1 flex items-center gap-1 text-xs text-red-600">
          <AlertCircle className="w-3.5 h-3.5" />{error}
        </p>
      )}
    </div>
  )
}
