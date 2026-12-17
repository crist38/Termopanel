export const metadata = {
  title: 'Cotizador Termopaneles',
  description: 'Cotizador de termopaneles',
}

import Script from 'next/script'
import { Navbar } from './components/Navbar'
import { getUsuario } from './actions/usuarios'

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const usuario = await getUsuario()
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <Script src="https://cdn.tailwindcss.com" strategy="beforeInteractive" />
        <style dangerouslySetInnerHTML={{__html: `
          input[type="number"]::-webkit-inner-spin-button,
          input[type="number"]::-webkit-outer-spin-button {
            -webkit-appearance: none;
            margin: 0;
          }
          input[type="number"] {
            -moz-appearance: textfield;
          }
        `}} />
      </head>
      <body suppressHydrationWarning className="bg-slate-50 min-h-screen">
        <Navbar usuario={usuario ? { nombre: usuario.nombre, rol: usuario.rol } : null} />
        {children}
      </body>
    </html>
  )
}
