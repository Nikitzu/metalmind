import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeNote(
  vault: string,
  rel: string,
  fields: Record<string, string>,
  body: string,
): Promise<void> {
  const abs = join(vault, rel);
  await mkdir(join(abs, '..'), { recursive: true });
  const fm = Object.entries(fields)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
  await writeFile(abs, `---\n${fm}\n---\n${body}\n`);
}
