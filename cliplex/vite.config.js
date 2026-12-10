import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// Imágenes de las flashcards: public/word-images/<idioma>/<palabra>.<ext>. Este plugin las lista
// al arrancar/compilar (módulo virtual `virtual:word-images`) para que la app sepa cuáles hay
// sin pedir archivos que no existen. Basta con añadir la imagen y desplegar (en desarrollo,
// reiniciar `npm run dev`).
const WORD_IMAGES_DIR = 'public/word-images'
const WORD_IMAGE_PATTERN = /\.(webp|png|jpe?g|svg)$/i
function wordImagesPlugin() {
  const id = 'virtual:word-images'
  const resolved = `\0${id}`
  return {
    name: 'lingua-word-images',
    resolveId: (source) => (source === id ? resolved : null),
    load(source) {
      if (source !== resolved) return null
      const index = {}
      if (existsSync(WORD_IMAGES_DIR)) {
        for (const lang of readdirSync(WORD_IMAGES_DIR, { withFileTypes: true })) {
          if (!lang.isDirectory()) continue
          const files = readdirSync(join(WORD_IMAGES_DIR, lang.name)).filter((file) => WORD_IMAGE_PATTERN.test(file))
          // { pt: { chapeu: 'chapeu.webp', ... } }
          index[lang.name] = Object.fromEntries(files.map((file) => [file.replace(WORD_IMAGE_PATTERN, '').normalize('NFC'), file]))
        }
      }
      return `export default ${JSON.stringify(index)}`
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    wordImagesPlugin(),
    VitePWA({
      // 'prompt': la nueva versión se instala en segundo plano y la app avisa con un botón
      // "Actualizar" (PwaUpdatePrompt). Así nadie queda atrapado en una versión vieja y no se
      // recarga la página a mitad de un repaso.
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'Lingua',
        short_name: 'Lingua',
        description: 'Aprende idiomas con clips reales, bóveda de palabras y repaso espaciado.',
        lang: 'es',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#020617',
        theme_color: '#020617',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Se precachea la app (HTML, JS, CSS, iconos). Las llamadas a la API (Render, otro
        // dominio) y a YouTube van siempre a la red, sin caché del SW.
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        // Las imágenes de las palabras no se precachean (pueden ser cientos): se guardan en
        // caché la primera vez que se ven.
        globIgnores: ['word-images/**'],
        runtimeCaching: [{
          urlPattern: ({ url }) => url.pathname.startsWith('/word-images/'),
          handler: 'CacheFirst',
          options: { cacheName: 'word-images', expiration: { maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 90 } },
        }],
        navigateFallback: '/index.html',
        // Nunca responder rutas de la API (incluido /api/admin/*) con el index.html cacheado.
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
})
