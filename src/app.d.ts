/** The git branch of the build, from `define` in vite.config.ts. */
declare const __BUILD_BRANCH__: string;

declare namespace App {
  // interface Locals {}
  // interface PageData {}
  // interface Error {}
  // interface Platform {}
}

declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
