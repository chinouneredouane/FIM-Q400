import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'

// Writes dist/precache.json: every built file, so the service worker can save them all
// (including the PDF reader used by the update page) for offline use.
function precacheList(): Plugin {
  return {
    name: 'precache-list',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve('dist')
      if (!fs.existsSync(dist)) return
      const files: string[] = []
      const walk = (d: string) => {
        for (const f of fs.readdirSync(d)) {
          const p = path.join(d, f)
          if (fs.statSync(p).isDirectory()) walk(p)
          else files.push('./' + path.relative(dist, p).split(path.sep).join('/'))
        }
      }
      walk(dist)
      const list = files.filter((f) => !/\/data\/|\/schem\/|sw\.js$|precache\.json$/.test(f))
      fs.writeFileSync(path.join(dist, 'precache.json'), JSON.stringify(list))
    },
  }
}

// base './' lets the built app run from GitHub Pages, a sub-folder on an intranet
// server, or straight from `npm run preview`.
export default defineConfig({
  base: './',
  plugins: [react(), precacheList()],
  build: { chunkSizeWarningLimit: 1500 },
})
