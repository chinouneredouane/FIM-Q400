// Uses the File System Access API (Chrome / Edge) so "Open original PDF"
// can read the user's own FIM folder without uploading anything.
import { kvGet, kvSet } from './lib';

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: 'read' }) => Promise<PermissionState>;
};

export async function pickPdfFolder(): Promise<string | null> {
  const w = window as unknown as { showDirectoryPicker?: (o?: object) => Promise<DirHandle> };
  if (!w.showDirectoryPicker) {
    alert('This browser cannot link a folder. Use Chrome or Edge, or set a PDF URL template.');
    return null;
  }
  try {
    const h = await w.showDirectoryPicker({ mode: 'read' });
    await kvSet('pdfDir', h);
    return h.name;
  } catch {
    return null;
  }
}

export async function pdfFolderName(): Promise<string | null> {
  const h = await kvGet<DirHandle>('pdfDir');
  return h?.name ?? null;
}

export async function openFimPdf(file: string): Promise<boolean> {
  const h = await kvGet<DirHandle>('pdfDir');
  if (!h) return false;
  try {
    if (h.queryPermission && (await h.queryPermission({ mode: 'read' })) !== 'granted') {
      if (!h.requestPermission || (await h.requestPermission({ mode: 'read' })) !== 'granted') return false;
    }
    const fh = await h.getFileHandle(file);
    const blob = await fh.getFile();
    const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    alert(`${file} was not found in the linked folder.`);
    return true;
  }
}
