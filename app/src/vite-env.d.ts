// The one build flag the app reads (see offline-shell.ts). Vite replaces it at build time.
interface ImportMetaEnv {
  readonly PROD: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
