import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function pagesBase(): string {
  const [, repository] = (process.env.GITHUB_REPOSITORY ?? '').split('/');
  const repositoryBase = repository && !repository.endsWith('.github.io') ? repository : '';
  const path = (process.env.PAGES_BASE ?? repositoryBase).replace(/^\/+|\/+$/g, '');
  return path ? `/${path}/` : '/';
}

export default defineConfig({
  plugins: [react()],
  base: pagesBase(),
});
