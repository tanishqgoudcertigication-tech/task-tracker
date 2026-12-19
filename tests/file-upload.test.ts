import { describe, expect, it } from 'vitest';
import {
  MAX_CSV_FILES,
  MAX_MULTI_PHOTOS,
  extractFilesFromDrop,
  extractFilesFromFileList,
  isIgnoredSystemFile,
  partitionValidCsvFiles,
  partitionValidPhotoFiles,
} from '@/lib/file-upload';

function makeFile(
  name: string,
  type: string,
  content: string | Uint8Array = 'data',
  webkitRelativePath?: string
): File {
  const bytes =
    typeof content === 'string'
      ? new TextEncoder().encode(content)
      : content;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy.buffer], name, { type });
  if (webkitRelativePath !== undefined) {
    Object.defineProperty(file, 'webkitRelativePath', {
      value: webkitRelativePath,
      configurable: true,
    });
  }
  return file;
}

describe('multi-file & folder upload helpers', () => {
  it('identifies OS metadata and hidden system files cleanly', () => {
    expect(isIgnoredSystemFile('.DS_Store')).toBe(true);
    expect(isIgnoredSystemFile('folder/Thumbs.db')).toBe(true);
    expect(isIgnoredSystemFile('folder/Desktop.ini')).toBe(true);
    expect(isIgnoredSystemFile('folder/._photo.png')).toBe(true);
    expect(isIgnoredSystemFile('.gitignore')).toBe(true);
    expect(isIgnoredSystemFile('folder/proof.jpg')).toBe(false);
    expect(isIgnoredSystemFile('schedule.csv')).toBe(false);
  });

  it('extractFilesFromFileList preserves webkitRelativePath and strips leading slashes', () => {
    const f1 = makeFile('a.png', 'image/png', 'abc', '/shift-photos/a.png');
    const f2 = makeFile('b.jpg', 'image/jpeg', 'def');

    const extracted = extractFilesFromFileList([f1, f2]);
    expect(extracted).toHaveLength(2);
    expect(extracted[0].relativePath).toBe('shift-photos/a.png');
    expect(extracted[1].relativePath).toBe('b.jpg');
    expect(extractFilesFromFileList(null)).toEqual([]);
  });

  it('extractFilesFromDrop recursively traverses dropped folders including multi-batch readEntries', async () => {
    const nestedPng = makeFile('nested.png', 'image/png', 'png-bytes');
    const topCsv = makeFile('week1.csv', 'text/csv', 'date,title\n2026-12-07,Clean');
    const extraJpg = makeFile('extra.jpg', 'image/jpeg', 'jpg-bytes');

    const rootDirEntry = {
      isFile: false,
      isDirectory: true,
      name: 'uploads-folder',
      createReader: () => {
        let call = 0;
        return {
          readEntries: (success: (entries: unknown[]) => void) => {
            call += 1;
            if (call === 1) {
              success([
                {
                  isFile: false,
                  isDirectory: true,
                  name: 'sub',
                  createReader: () => {
                    let subCall = 0;
                    return {
                      readEntries: (subSuccess: (entries: unknown[]) => void) => {
                        subCall += 1;
                        if (subCall === 1) {
                          subSuccess([
                            {
                              isFile: true,
                              isDirectory: false,
                              name: 'nested.png',
                              file: (ok: (f: File) => void) => ok(nestedPng),
                            },
                          ]);
                        } else {
                          subSuccess([]);
                        }
                      },
                    };
                  },
                },
                {
                  isFile: true,
                  isDirectory: false,
                  name: 'week1.csv',
                  file: (ok: (f: File) => void) => ok(topCsv),
                },
              ]);
            } else if (call === 2) {
              // Simulate second batch (>100 entries in Chromium)
              success([
                {
                  isFile: true,
                  isDirectory: false,
                  name: 'extra.jpg',
                  file: (ok: (f: File) => void) => ok(extraJpg),
                },
              ]);
            } else {
              success([]);
            }
          },
        };
      },
    };

    const fakeDrop = {
      items: [
        {
          kind: 'file',
          webkitGetAsEntry: () => rootDirEntry,
          getAsFile: () => null,
        },
      ],
      files: [] as unknown as FileList,
    } as unknown as DataTransfer;

    const extracted = await extractFilesFromDrop(fakeDrop);
    expect(extracted.map((x) => x.relativePath)).toEqual([
      'uploads-folder/sub/nested.png',
      'uploads-folder/week1.csv',
      'uploads-folder/extra.jpg',
    ]);
  });

  it('partitionValidPhotoFiles filters junk, rejects bad types/oversized files, and caps at maxCount', () => {
    const oversizedBytes = new Uint8Array(6 * 1024 * 1024);
    const entries = extractFilesFromFileList([
      makeFile('.DS_Store', 'application/octet-stream', 'junk', 'photos/.DS_Store'),
      makeFile('notes.txt', 'text/plain', 'hello', 'photos/notes.txt'),
      makeFile('huge.png', 'image/png', oversizedBytes, 'photos/huge.png'),
      makeFile('checklist.pdf', 'application/pdf', '%PDF-1.4 mock', 'photos/checklist.pdf'),
      // Folder drops on some OSes omit MIME on PDFs — should normalize safely from .pdf extension
      makeFile('sop-guide.pdf', '', '%PDF-1.4 sop', 'photos/nested/sop-guide.pdf'),
      ...Array.from({ length: MAX_MULTI_PHOTOS }, (_, idx) =>
        makeFile(`img-${idx}.png`, 'image/png', 'ok', `photos/img-${idx}.png`)
      ),
    ]);

    const result = partitionValidPhotoFiles(entries);
    expect(result.ignoredCount).toBe(1);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected[0].name).toBe('photos/notes.txt');
    expect(result.rejected[1].name).toBe('photos/huge.png');
    expect(result.accepted).toHaveLength(MAX_MULTI_PHOTOS);
    expect(result.accepted[0].relativePath).toBe('photos/checklist.pdf');
    expect(result.accepted[1].relativePath).toBe('photos/nested/sop-guide.pdf');
    expect(result.truncatedCount).toBe(2);
  });

  it('partitionValidCsvFiles filters mixed folders for non-empty CSVs and enforces maxCount', () => {
    const entries = extractFilesFromFileList([
      makeFile('Thumbs.db', 'application/octet-stream', 'junk', 'schedules/Thumbs.db'),
      makeFile('readme.md', 'text/markdown', '# docs', 'schedules/readme.md'),
      makeFile('empty.csv', 'text/csv', '', 'schedules/empty.csv'),
      ...Array.from({ length: MAX_CSV_FILES + 1 }, (_, idx) =>
        makeFile(
          `team-${idx}.csv`,
          idx % 2 === 0 ? 'text/csv' : 'application/vnd.ms-excel',
          'date,title\n2026-12-07,Shift check',
          `schedules/team-${idx}.csv`
        )
      ),
    ]);

    const result = partitionValidCsvFiles(entries);
    expect(result.ignoredCount).toBe(1);
    expect(result.rejected.map((r) => r.name)).toEqual([
      'schedules/readme.md',
      'schedules/empty.csv',
    ]);
    expect(result.accepted).toHaveLength(MAX_CSV_FILES);
    expect(result.truncatedCount).toBe(1);
  });
});
