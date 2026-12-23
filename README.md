# Santa’s Workshop — Web Edition

Standalone browser build of **Santa’s Workshop** (TypeScript + Three.js + WebGL2), ready for GitHub Pages.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```

Static output is emitted to `dist/` with relative asset paths (`base: './'`) and includes a GitHub Actions workflow (`.github/workflows/deploy.yml`) for one-click GitHub Pages deployment.
