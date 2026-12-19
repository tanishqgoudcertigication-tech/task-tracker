import { validatePhotoFile } from './photos';

export const MAX_MULTI_PHOTOS = 10;
export const MAX_CSV_FILES = 20;

export interface ExtractedFileItem {
  file: File;
  relativePath: string;
}

export interface FilePartitionResult {
  accepted: ExtractedFileItem[];
  rejected: Array<{ name: string; reason: string }>;
  ignoredCount: number;
  truncatedCount: number;
}

interface DropEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: DropEntryLike[]) => void,
      error?: (err: unknown) => void
    ) => void;
  };
}

const IGNORED_SYSTEM_FILES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  'icon\r',
]);

/**
 * Identifies hidden OS metadata files inside dropped or uploaded folders.
 */
export function isIgnoredSystemFile(fileName: string): boolean {
  const base = fileName.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (!base) return true;
  if (IGNORED_SYSTEM_FILES.has(base)) return true;
  if (base.startsWith('._') || base.startsWith('.git')) return true;
  return false;
}

/**
 * Extracts normalized file + relative path pairs from an HTML FileList or File array.
 */
export function extractFilesFromFileList(
  fileList: FileList | File[] | null | undefined
): ExtractedFileItem[] {
  if (!fileList) return [];
  const files = Array.from(fileList);
  return files.map((file) => {
    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    return {
      file,
      relativePath: rel.replace(/^[/\\]+/, ''),
    };
  });
}

async function readDirectoryEntriesRecursive(
  dirEntry: DropEntryLike,
  parentPath: string
): Promise<ExtractedFileItem[]> {
  if (!dirEntry.createReader) return [];
  const reader = dirEntry.createReader();

  const readBatch = (): Promise<DropEntryLike[]> =>
    new Promise((resolve) => {
      reader.readEntries(
        (batch) => resolve(batch || []),
        () => resolve([])
      );
    });

  const allEntries: DropEntryLike[] = [];
  // Chromium caps readEntries at 100 entries per call, so loop until empty batch
  while (true) {
    const batch = await readBatch();
    if (batch.length === 0) break;
    allEntries.push(...batch);
  }

  const collected: ExtractedFileItem[] = [];
  for (const child of allEntries) {
    const childPath = parentPath ? `${parentPath}/${child.name}` : child.name;
    if (child.isFile && child.file) {
      const file = await new Promise<File | null>((resolve) => {
        child.file?.(
          (f) => resolve(f),
          () => resolve(null)
        );
      });
      if (file) {
        collected.push({ file, relativePath: childPath });
      }
    } else if (child.isDirectory) {
      const nested = await readDirectoryEntriesRecursive(child, childPath);
      collected.push(...nested);
    }
  }
  return collected;
}

/**
 * Extracts all dropped files and recursively traverses dropped folders cleanly.
 */
export async function extractFilesFromDrop(
  dataTransfer: DataTransfer | null | undefined
): Promise<ExtractedFileItem[]> {
  if (!dataTransfer) return [];

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  if (items.length > 0 && typeof items[0]?.webkitGetAsEntry === 'function') {
    const collected: ExtractedFileItem[] = [];
    for (const item of items) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry() as unknown as DropEntryLike | null;
      if (!entry) {
        const fallbackFile = item.getAsFile();
        if (fallbackFile) {
          collected.push({ file: fallbackFile, relativePath: fallbackFile.name });
        }
        continue;
      }

      if (entry.isDirectory) {
        const dirFiles = await readDirectoryEntriesRecursive(entry, entry.name);
        collected.push(...dirFiles);
      } else if (entry.isFile && entry.file) {
        const file = await new Promise<File | null>((resolve) => {
          entry.file?.(
            (f) => resolve(f),
            () => resolve(null)
          );
        });
        if (file) {
          collected.push({ file, relativePath: file.name });
        }
      }
    }
    return collected;
  }

  return extractFilesFromFileList(dataTransfer.files);
}

/**
 * Filters and validates image files from multi-file or folder selections cleanly.
 */
export function partitionValidPhotoFiles(
  entries: ExtractedFileItem[],
  maxCount: number = MAX_MULTI_PHOTOS
): FilePartitionResult {
  const accepted: ExtractedFileItem[] = [];
  const rejected: Array<{ name: string; reason: string }> = [];
  let ignoredCount = 0;
  let truncatedCount = 0;

  for (const item of entries) {
    if (isIgnoredSystemFile(item.relativePath || item.file.name)) {
      ignoredCount += 1;
      continue;
    }

    const validationError = validatePhotoFile({
      type: item.file.type,
      size: item.file.size,
      name: item.file.name,
    });
    if (validationError) {
      rejected.push({
        name: item.relativePath || item.file.name,
        reason: validationError,
      });
      continue;
    }

    if (accepted.length >= maxCount) {
      truncatedCount += 1;
      continue;
    }

    accepted.push(item);
  }

  return { accepted, rejected, ignoredCount, truncatedCount };
}

/**
 * Filters valid CSV files from multi-file or folder uploads cleanly.
 */
export function partitionValidCsvFiles(
  entries: ExtractedFileItem[],
  maxCount: number = MAX_CSV_FILES
): FilePartitionResult {
  const accepted: ExtractedFileItem[] = [];
  const rejected: Array<{ name: string; reason: string }> = [];
  let ignoredCount = 0;
  let truncatedCount = 0;

  for (const item of entries) {
    const label = item.relativePath || item.file.name;
    if (isIgnoredSystemFile(label)) {
      ignoredCount += 1;
      continue;
    }

    const lowerName = item.file.name.toLowerCase();
    const isCsv =
      lowerName.endsWith('.csv') ||
      item.file.type === 'text/csv' ||
      item.file.type === 'application/vnd.ms-excel';

    if (!isCsv) {
      rejected.push({ name: label, reason: 'Not a .csv file.' });
      continue;
    }

    if (item.file.size <= 0) {
      rejected.push({ name: label, reason: 'CSV file is empty.' });
      continue;
    }

    if (accepted.length >= maxCount) {
      truncatedCount += 1;
      continue;
    }

    accepted.push(item);
  }

  return { accepted, rejected, ignoredCount, truncatedCount };
}
