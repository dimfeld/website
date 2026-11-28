// Create a long-lived Micropub access token for a script or an agent. Prints it once; the
// database stores only its hash.
//
// Usage:
//   pnpm create-token [--remote] [--scope "create update delete undelete media"] \
//     [--description "What the token is for"]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { issueToken } from '../workers/micropub/src/tokens.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name: string) {
  let i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

let remote = process.argv.includes('--remote');
let scope = arg('scope') ?? 'create update delete undelete media';
let description = arg('description') ?? 'Created with pnpm create-token';

let proxy = await getPlatformProxy<{ DB: D1Database }>({
  configPath: remote
    ? path.join(root, 'scripts/import-content/wrangler.remote.jsonc')
    : path.join(root, 'wrangler.jsonc'),
});
try {
  let token = await issueToken(proxy.env.DB, {
    clientId: 'cli',
    scope,
    me: 'https://imfeld.dev/',
    description,
  });
  console.log(
    `Token (${remote ? 'remote' : 'local'} database, scopes: ${scope}):`
  );
  console.log(token);
} finally {
  await proxy.dispose();
}
