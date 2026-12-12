import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    '127.0.0.1',
    'localhost',
    '192.168.1.77',
  ],
  // Modelo 3D fuera de public/: se entrega sólo con sesión desde esta ruta, así que debe viajar dentro de su función.
  outputFileTracingIncludes: {
    '/api/mapa-3d/\\[\\.\\.\\.ruta\\]': ['./mapa-3d/fastlook/**/*'],
  },
}

export default nextConfig