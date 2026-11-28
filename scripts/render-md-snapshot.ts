// Render every Markdown file in posts/ and notes/ with the current renderer and write the HTML
// to a folder. Used to check that renderer changes do not alter existing content.
// Usage: pnpm exec tsx scripts/render-md-snapshot.ts <output dir>
import fs from 'node:fs';
import path from 'node:path';
import frontMatter from 'front-matter';
import renderer from '../src/lib/markdown.ts';

const out = process.argv[2];
if (!out) {
  throw new Error('Usage: render-md-snapshot.ts <output dir>');
}
fs.mkdirSync(out, { recursive: true });

const render = renderer();
for (const dir of ['posts', 'notes']) {
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const { body } = frontMatter(fs.readFileSync(path.join(dir, file), 'utf8'));
    const id = file.slice(0, -3);
    const html = render(body.trim(), {
      url: `/${dir === 'posts' ? 'writing' : 'notes'}/${id}`,
    });
    fs.writeFileSync(path.join(out, `${dir}-${id}.html`), html);
  }
}
