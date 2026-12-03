import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'

import App from './App.vue'
import { branding } from './branding'
import { getDesign } from './designs/manifest'
import 'virtual:uno.css'

// Real HTML5-history routing (no hash): `/` is the gallery, `/m/:slug` a design's
// generator. Views are lazy so the gallery landing stays light. BASE_URL carries
// a subpath if the host needs one. Deep-link refresh is the host's job: Cloudflare
// serves index.html for unknown paths (wrangler.jsonc); dist/404.html (the
// spaFallback plugin in vite.config.ts) does the same on hosts like GitHub Pages.
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'gallery',
      component: () => import('./views/Gallery.vue'),
    },
    {
      path: '/m/:slug',
      name: 'generator',
      component: () => import('./views/Generator.vue'),
      props: true,
    },
    // Unknown paths fall back to the gallery.
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

// The tab title follows the route: the design's name on a generator page, the
// gallery's own title (the one in index.html) everywhere else.
const galleryTitle = `${branding.galleryName} — ${branding.engineName}`
router.afterEach((to) => {
  const design = to.name === 'generator'
    ? getDesign(String(to.params.slug))
    : undefined
  document.title = design
    ? `${design.name} — ${branding.galleryName}`
    : galleryTitle
})

createApp(App).use(router).mount('#app')
