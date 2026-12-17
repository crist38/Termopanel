// Usuarios de la app: cuentas de Firebase Authentication (correo + contraseña)
// del proyecto de Firebase de Termopanel. Se administran en la consola de Firebase
// (Authentication → Users). La sesión se guarda en una cookie firmada con SESSION_SECRET.

import { signPayload, verifyPayload } from '@/lib/session'

export const COOKIE_USUARIO = 'prowin_usuario'
export const SESION_USUARIO_SEGUNDOS = 60 * 60 * 12 // 12 horas

/** Dominio que se agrega cuando se escribe solo el nombre de usuario (ej. "yanina"). */
export const DOMINIO_USUARIOS = (process.env.LOGIN_DOMAIN || 'prowindows.local').trim()

export type Rol = 'admin' | 'usuario'

export interface Usuario {
  id: string
  email: string
  nombre: string
  rol: Rol
}

/** "yanina" → "yanina@prowindows.local"; un correo completo se deja igual. */
export function normalizarUsuario(valor: string): string {
  const v = valor.trim().toLowerCase()
  return v.includes('@') ? v : `${v}@${DOMINIO_USUARIOS}`
}

function correosAdmin(): string[] {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => normalizarUsuario(e))
    .filter((e) => e.length > 1 && !e.startsWith('@'))
}

export function rolDe(email: string): Rol {
  return correosAdmin().includes(email.toLowerCase()) ? 'admin' : 'usuario'
}

export async function crearTokenUsuario(u: Usuario): Promise<string | null> {
  return signPayload({ tipo: 'usuario', ...u }, SESION_USUARIO_SEGUNDOS)
}

export async function leerTokenUsuario(token: string | undefined): Promise<Usuario | null> {
  const d = await verifyPayload(token)
  if (!d || d.tipo !== 'usuario' || typeof d.id !== 'string' || typeof d.email !== 'string') return null
  return {
    id: d.id,
    email: d.email,
    nombre: typeof d.nombre === 'string' ? d.nombre : d.email.split('@')[0],
    // El rol se recalcula con ADMIN_EMAILS, así quitar un admin tiene efecto inmediato
    rol: rolDe(d.email),
  }
}

const MENSAJES: Record<string, string> = {
  INVALID_LOGIN_CREDENTIALS: 'Usuario o contraseña incorrectos',
  INVALID_PASSWORD: 'Usuario o contraseña incorrectos',
  EMAIL_NOT_FOUND: 'Usuario o contraseña incorrectos',
  INVALID_EMAIL: 'Usuario o contraseña incorrectos',
  USER_DISABLED: 'Este usuario está deshabilitado',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo',
  OPERATION_NOT_ALLOWED: 'El inicio de sesión con correo y contraseña no está activado en Firebase',
}

/** Valida usuario y contraseña contra Firebase Authentication (API REST). */
export async function autenticar(
  usuario: string,
  password: string,
  origen?: string
): Promise<{ ok: true; usuario: Usuario } | { ok: false; error: string }> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY
  if (!apiKey) return { ok: false, error: 'Falta la configuración de Firebase en el servidor' }
  if (!usuario.trim() || !password) return { ok: false, error: 'Ingresa usuario y contraseña' }

  const email = normalizarUsuario(usuario)
  let res: Response
  try {
    res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(origen ? { Referer: origen } : {}) },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      }
    )
  } catch {
    return { ok: false, error: 'No se pudo conectar con Firebase' }
  }

  const datos = await res.json().catch(() => ({}))
  if (!res.ok) {
    const codigo = String(datos?.error?.message || '').split(' ')[0].split(':')[0]
    return { ok: false, error: MENSAJES[codigo] || `No se pudo iniciar sesión (${codigo || res.status})` }
  }

  const correo = String(datos.email || email).toLowerCase()
  return {
    ok: true,
    usuario: {
      id: String(datos.localId),
      email: correo,
      nombre: String(datos.displayName || correo.split('@')[0]),
      rol: rolDe(correo),
    },
  }
}
