import { NextResponse, type NextRequest } from 'next/server'
import { leerTokenUsuario, COOKIE_USUARIO } from '@/lib/usuarios'

// Todas las páginas y acciones exigen sesión, salvo /login y los archivos estáticos.
// /admin solo para los correos de ADMIN_EMAILS.
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const usuario = await leerTokenUsuario(request.cookies.get(COOKIE_USUARIO)?.value)

  if (pathname === '/login') {
    return usuario ? NextResponse.redirect(new URL('/', request.url)) : NextResponse.next()
  }

  if (!usuario) {
    // Acciones de servidor y llamadas que no son navegación: 401 en vez de redirigir
    if (request.method !== 'GET' || request.headers.get('next-action')) {
      return new NextResponse('Sesión expirada. Vuelve a iniciar sesión.', { status: 401 })
    }
    const url = new URL('/login', request.url)
    url.searchParams.set('next', pathname + search)
    return NextResponse.redirect(url)
  }

  if (pathname.startsWith('/admin') && usuario.rol !== 'admin') {
    return NextResponse.redirect(new URL('/', request.url))
  }

  return NextResponse.next()
}

export const config = {
  // Excluye archivos de Next y los que tienen extensión (logo, imágenes, etc.)
  matcher: ['/((?!_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)'],
}
