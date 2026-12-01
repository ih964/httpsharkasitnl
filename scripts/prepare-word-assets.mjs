import { cp, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
// Distribute the editor/font copyright notices with the built browser assets.
for (const name of ['core', 'react', 'fonts']) {
  const source = resolve('node_modules/@docx-editor.dev', name);
  const target = resolve('public/word-editor-assets/licenses', name);
  await mkdir(target, { recursive: true });
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'licenses']) {
    await cp(resolve(source, file), resolve(target, file), { recursive: true });
  }
}
