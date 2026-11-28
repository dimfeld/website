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
