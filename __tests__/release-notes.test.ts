import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import packageMetadata from '../package.json';

const validator = resolve('scripts/validate-release-notes.mjs');
const { name, version } = packageMetadata;
const notesPath = `docs/releases/${version}.md`;

describe('curated release notes', () => {
  it('validates the notes for the current package version', () => {
    expect(execFileSync(process.execPath, [validator], { encoding: 'utf8' })).toContain(
      `Validated curated release notes: ${notesPath}`,
    );
  });

  it('rejects a release document with a missing required section', () => {
    const root = mkdtempSync(join(tmpdir(), 'image-fingerprint-release-notes-'));
    try {
      mkdirSync(join(root, 'docs', 'releases'), { recursive: true });
      writeFileSync(join(root, 'package.json'), JSON.stringify({ name, version }));
      const contents = readFileSync(notesPath, 'utf8');
      writeFileSync(
        join(root, notesPath),
        contents.replace('## Breaking changes', '## Migration notes'),
      );

      expect(() =>
        execFileSync(process.execPath, [validator, '--root', root], {
          encoding: 'utf8',
          stdio: 'pipe',
        }),
      ).toThrow(/missing "## Breaking changes"/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
