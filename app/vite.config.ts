import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base './' lets the built app run from GitHub Pages, a sub-folder on an intranet
// server, or straight from `npm run preview`.
export default defineConfig({
  base: './',
  plugins: [react()],
})
