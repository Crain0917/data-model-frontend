/**
 * 导出文件下载编排：多文件并行 + Range 断点续传。
 * 优先使用 File System Access API 直接写入用户选择的目录；
 * 浏览器不支持时退回逐个文件的内存下载。
 */

export interface DownloadTarget {
  fileName: string;
  url: string;
  size: number;
  crc32?: string | null;
}

export type DownloadFileStatus = 'pending' | 'downloading' | 'done' | 'error';

export interface DownloadFileState {
  fileName: string;
  size: number;
  received: number;
  status: DownloadFileStatus;
  error?: string;
}

export interface DownloadProgress {
  files: DownloadFileState[];
  totalBytes: number;
  receivedBytes: number;
  status: 'running' | 'done' | 'error' | 'canceled';
  error?: string;
  mode: 'fsa' | 'browser';
  savedToDir?: string | null;
}

export interface DownloadHandle {
  promise: Promise<void>;
  cancel: () => void;
}

interface FsWritable {
  write(data: { type: 'write'; position: number; data: Uint8Array }): Promise<void>;
  truncate(size: number): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

interface FsFileHandle {
  createWritable(options?: { keepExistingData?: boolean }): Promise<FsWritable>;
}

export interface FsDirHandle {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandle>;
}

interface WindowWithDirPicker extends Window {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite';
    id?: string;
  }) => Promise<FsDirHandle>;
}

interface FileSink {
  write(chunk: Uint8Array, position: number): Promise<void>;
  reset(): Promise<void>;
  finish(): Promise<void>;
  abort(): Promise<void>;
}

const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 600;

function delay(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

function abortError() {
  return new DOMException('下载已取消', 'AbortError');
}

function baseName(name: string) {
  const trimmed = (name || '').trim();
  const part = trimmed.split(/[\\/]/).pop() || trimmed;
  return part || 'export-file';
}

export function supportsDirectoryPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDirPicker).showDirectoryPicker === 'function'
  );
}

/** 必须在用户点击的同步调用链里调用，否则浏览器会拒绝。 */
export async function pickDownloadDirectory(): Promise<FsDirHandle | null> {
  if (!supportsDirectoryPicker()) return null;
  const picker = (window as WindowWithDirPicker).showDirectoryPicker;
  if (!picker) return null;
  return picker({ mode: 'readwrite', id: 'dataflow-export' });
}

function createFsaSink(dir: FsDirHandle, fileName: string): () => Promise<FileSink> {
  return async () => {
    const fileHandle = await dir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    return {
      write: (chunk, position) => writable.write({ type: 'write', position, data: chunk }),
      reset: () => writable.truncate(0),
      finish: () => writable.close(),
      abort: async () => {
        try {
          await writable.abort?.();
        } catch {
          // 写入流已关闭时忽略
        }
      },
    };
  };
}

function createMemorySink(fileName: string): () => Promise<FileSink> {
  return async () => {
    let parts: Uint8Array[] = [];
    return {
      write: async (chunk) => {
        parts.push(chunk);
      },
      reset: async () => {
        parts = [];
      },
      finish: async () => {
        const blob = new Blob(parts as BlobPart[], { type: 'application/octet-stream' });
        triggerBrowserDownload(blob, fileName);
      },
      abort: async () => {
        parts = [];
      },
    };
  };
}

function triggerBrowserDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function fetchFileToSink(
  target: DownloadTarget,
  sink: FileSink,
  signal: AbortSignal,
  onChunk: (bytes: number) => void,
): Promise<void> {
  const expected = Math.max(0, Number(target.size) || 0);
  let received = 0;
  let attempt = 0;

  while (expected <= 0 || received < expected) {
    if (signal.aborted) throw abortError();
    try {
      const headers: Record<string, string> = {};
      if (received > 0) headers.Range = `bytes=${received}-`;
      const response = await fetch(target.url, { headers, signal });
      if (!response.ok) {
        throw new Error(`下载失败（HTTP ${response.status}）`);
      }
      // 服务端未按 Range 返回：从头重写，避免拼接脏数据
      if (received > 0 && response.status === 200) {
        await sink.reset();
        onChunk(-received);
        received = 0;
      }
      if (!response.body) {
        const buffer = new Uint8Array(await response.arrayBuffer());
        if (buffer.length) {
          await sink.write(buffer, received);
          received += buffer.length;
          onChunk(buffer.length);
        }
      } else {
        const reader = response.body.getReader();
        while (true) {
          if (signal.aborted) {
            await reader.cancel().catch(() => undefined);
            throw abortError();
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length) {
            await sink.write(value, received);
            received += value.length;
            onChunk(value.length);
          }
        }
      }
      if (expected <= 0) break;
      if (received < expected) {
        attempt += 1;
        if (attempt >= MAX_ATTEMPTS) throw new Error('文件分片下载不完整');
        await delay(RETRY_BASE_MS * attempt);
      }
    } catch (error) {
      if (signal.aborted) throw abortError();
      attempt += 1;
      if (attempt >= MAX_ATTEMPTS) throw error;
      await delay(RETRY_BASE_MS * attempt);
    }
  }
  await sink.finish();
}

export interface ExportManifestLike {
  checksumReady?: boolean;
  exportTaskId?: string | number;
  fileList?: Array<{ fileName: string; size: number; etag?: string | null; crc32?: string | null }>;
}

/** 把下载清单写成可下载的 manifest.json（与分片走同一套保存逻辑）。 */
export function buildManifestTarget(
  manifest: ExportManifestLike | null | undefined,
): DownloadTarget | null {
  if (!manifest) return null;
  const json = JSON.stringify(manifest, null, 2);
  return {
    fileName: 'manifest.json',
    url: `data:application/json;charset=utf-8,${encodeURIComponent(json)}`,
    size: new TextEncoder().encode(json).length,
  };
}

export function mergeDownloadTargets(info: {
  manifest?: { fileList?: Array<{ fileName: string; size: number; crc32?: string | null }> };
  files?: Array<{ fileName: string; url: string; size: number }>;
}): DownloadTarget[] {
  const manifestFiles = info.manifest?.fileList || [];
  const urlFiles = info.files || [];
  const byName = new Map(manifestFiles.map((f) => [f.fileName, f]));
  return urlFiles.map((file) => {
    const meta = byName.get(file.fileName);
    return {
      fileName: baseName(file.fileName),
      url: file.url,
      size: Number(meta?.size ?? file.size ?? 0) || 0,
      crc32: meta?.crc32 ?? null,
    };
  });
}

/**
 * 启动下载。dir 存在时写入该目录（并行，4 并发）；
 * 否则逐个触发浏览器下载。
 */
export function runExportDownload(
  targets: DownloadTarget[],
  options: {
    dir?: FsDirHandle | null;
    concurrency?: number;
    onProgress: (progress: DownloadProgress) => void;
  },
): DownloadHandle {
  const controller = new AbortController();
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const mode: 'fsa' | 'browser' = options.dir ? 'fsa' : 'browser';
  const files: DownloadFileState[] = targets.map((t) => ({
    fileName: t.fileName,
    size: t.size,
    received: 0,
    status: 'pending',
  }));
  const totalBytes = targets.reduce((sum, t) => sum + Math.max(0, t.size), 0);
  let canceledByUser = false;
  let fatal: unknown = null;
  let lastEmit = 0;
  let pendingTimer: number | null = null;

  const emit = (
    status: DownloadProgress['status'],
    extra?: { error?: string; savedToDir?: string | null },
  ) => {
    options.onProgress({
      files: files.map((f) => ({ ...f })),
      totalBytes,
      receivedBytes: files.reduce((sum, f) => sum + f.received, 0),
      status,
      mode,
      savedToDir: extra?.savedToDir ?? options.dir?.name ?? null,
      ...(extra?.error ? { error: extra.error } : {}),
    });
  };

  const clearPending = () => {
    if (pendingTimer != null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  /** 大文件进度按 150ms 节流，避免每个分片都触发整页重渲染。 */
  const emitProgress = () => {
    const now = Date.now();
    if (now - lastEmit >= 150) {
      lastEmit = now;
      emit('running');
      return;
    }
    if (pendingTimer == null) {
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        lastEmit = Date.now();
        emit('running');
      }, 150);
    }
  };

  const promise = (async () => {
    if (!targets.length) {
      clearPending();
      emit('done');
      return;
    }
    emit('running');
    let cursor = 0;

    const runOne = async (index: number) => {
      if (controller.signal.aborted) throw abortError();
      const target = targets[index];
      const state = files[index];
      state.status = 'downloading';
      emit('running');
      const sinkFactory =
        mode === 'fsa' && options.dir
          ? createFsaSink(options.dir, target.fileName)
          : createMemorySink(target.fileName);
      const sink = await sinkFactory();
      try {
        await fetchFileToSink(target, sink, controller.signal, (delta) => {
          state.received = Math.max(0, state.received + delta);
          emitProgress();
        });
        state.status = 'done';
        if (target.size > 0) state.received = target.size;
        emit('running');
      } catch (error) {
        state.status = 'error';
        state.error = error instanceof Error ? error.message : '下载失败';
        await sink.abort();
        if (!fatal && !controller.signal.aborted) {
          fatal = error;
          // 让其余并发任务尽快停下
          controller.abort();
        }
        emit('running');
        throw error;
      }
    };

    const worker = async () => {
      while (!controller.signal.aborted && cursor < targets.length) {
        const index = cursor;
        cursor += 1;
        if (index >= targets.length) return;
        await runOne(index);
      }
    };

    try {
      if (mode === 'browser') {
        // 逐个文件下载，避免同时占用大量内存
        for (let i = 0; i < targets.length; i += 1) {
          if (controller.signal.aborted) throw abortError();
          await runOne(i);
        }
      } else {
        const workerCount = Math.min(concurrency, targets.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      }
      if (controller.signal.aborted) throw abortError();
      clearPending();
      emit('done');
    } catch (error) {
      clearPending();
      if (canceledByUser) {
        emit('canceled');
        return;
      }
      emit('error', {
        error:
          (fatal instanceof Error && fatal.message) ||
          (error instanceof Error ? error.message : '下载失败'),
      });
      throw error;
    }
  })();

  return {
    promise,
    cancel: () => {
      canceledByUser = true;
      if (!controller.signal.aborted) controller.abort();
    },
  };
}
