'use client'

import { useActionState } from 'react'
import { iniciarSesion } from '@/app/actions/usuarios'
import { LogIn } from 'lucide-react'

export function LoginForm({ next }: { next: string }) {
  const [estado, accion, enviando] = useActionState(iniciarSesion, null)

  return (
    <div className="min-h-[calc(100vh-56px)] flex items-center justify-center px-4">
      <form action={accion} className="w-full max-w-sm bg-white rounded-xl shadow-md p-8 space-y-5">
        <div className="text-center">
          <img src="/logo-texto.png" alt="PRO WINDOWS" className="h-10 mx-auto object-contain" />
          <h1 className="mt-4 text-lg font-semibold text-slate-800">Ingresar</h1>
        </div>

        <input type="hidden" name="next" value={next} />

        <label className="block">
          <span className="text-sm text-slate-600">Usuario</span>
          <input
            name="usuario"
            autoComplete="username"
            autoCapitalize="none"
            required
            autoFocus
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#7a5973]"
          />
        </label>

        <label className="block">
          <span className="text-sm text-slate-600">Contraseña</span>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#7a5973]"
          />
        </label>

        {estado?.error && (
          <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-md px-3 py-2">
            {estado.error}
          </p>
        )}

        <button
          type="submit"
          disabled={enviando}
          className="w-full flex items-center justify-center gap-2 rounded-md bg-[#7a5973] text-white py-2.5 font-medium hover:bg-[#6b4c64] disabled:opacity-60"
        >
          <LogIn size={18} />
          {enviando ? 'Ingresando…' : 'Ingresar'}
        </button>
      </form>
    </div>
  )
}
