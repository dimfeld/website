/** Settings that wrangler types does not list. */
declare namespace Cloudflare {
  interface Env {
    /** Shared with the Micropub Worker; authorizes cache purges. Set with `wrangler secret put`. */
    PURGE_SECRET?: string;
  }
}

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
