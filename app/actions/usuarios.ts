'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  autenticar,
  crearTokenUsuario,
  leerTokenUsuario,
  COOKIE_USUARIO,
  SESION_USUARIO_SEGUNDOS,
  type Usuario,
} from '@/lib/usuarios'

/** Usuario con sesión abierta, o null. */
export async function getUsuario(): Promise<Usuario | null> {
  const cookieStore = await cookies()
  return leerTokenUsuario(cookieStore.get(COOKIE_USUARIO)?.value)
}

/** Ruta interna segura a la que volver después del login. */
function destinoSeguro(valor: unknown): string {
  const v = typeof valor === 'string' ? valor : ''
  return v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/login') ? v : '/'
}

export async function iniciarSesion(
  _prev: { error: string } | null,
  form: FormData
): Promise<{ error: string }> {
  const h = await headers()
  const host = h.get('host')
  const origen = host ? `${h.get('x-forwarded-proto') || 'https'}://${host}/` : undefined

  const r = await autenticar(String(form.get('usuario') || ''), String(form.get('password') || ''), origen)
  if (!r.ok) return { error: r.error }

  const token = await crearTokenUsuario(r.usuario)
  if (!token) return { error: 'Falta SESSION_SECRET (mínimo 32 caracteres) en el servidor' }

  const cookieStore = await cookies()
  cookieStore.set(COOKIE_USUARIO, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESION_USUARIO_SEGUNDOS,
  })
  redirect(destinoSeguro(form.get('next')))
}

export async function cerrarSesion(): Promise<void> {
  const cookieStore = await cookies()
  cookieStore.delete(COOKIE_USUARIO)
  redirect('/login')
}
