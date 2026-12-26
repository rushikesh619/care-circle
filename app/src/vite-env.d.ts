// The build flags the app reads (see offline-shell.ts and pdf-engine.ts). Vite replaces them at
// build time.
interface ImportMetaEnv {
  readonly PROD: boolean;
  readonly DEV: boolean;
  readonly BASE_URL: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
// A file imported with "?url" is copied to the build as it is; the import is its address.
declare module '*?url' {
  const url: string;
  export default url;
}
