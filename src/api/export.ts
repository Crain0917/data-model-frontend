import { ApiError, http } from './http';
import { exportMock } from './mock/exportMock';

export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';

/** 契约：POST /api/export/tasks 的格式枚举。 */
export type ExportFormat =
  | 'csv'
  | 'csv_with_names'
  | 'csv_with_names_and_types'
  | 'parquet'
  | 'orc';

/** 契约：导出任务状态。 */
export type ExportStatus =
  | 'INIT'
  | 'DORIS_EXPORTING'
  | 'DORIS_EXPORT_SUCCESS'
  | 'DORIS_EXPORT_FAILED';

/** 契约：CRC 校验状态。 */
export type ExportCrcStatus = 'NONE' | 'CRC_RUNNING' | 'CRC_SUCCESS' | 'CRC_FAIL';

export const EXPORT_FORMATS: Array<{
  value: ExportFormat;
  label: string;
  desc: string;
}> = [
  { value: 'csv', label: 'CSV', desc: '逗号分隔纯文本，兼容性最好' },
  { value: 'csv_with_names', label: 'CSV（含列名）', desc: '首行输出列名，便于阅读' },
  {
    value: 'csv_with_names_and_types',
    label: 'CSV（含列名与类型）',
    desc: '首行列为 name/type，便于二次导入',
  },
  { value: 'parquet', label: 'Parquet', desc: '列式压缩，大数据量优先' },
  { value: 'orc', label: 'ORC', desc: '列式压缩，大数据量优先' },
];

export interface ExportEligibility {
  eligible: boolean;
  reason?: string | null;
  targetTable?: string | null;
  lastRunStatus?: string | null;
}

export interface ExportTaskRecord {
  id: string;
  flowId: string;
  flowName: string;
  nodeId: string;
  nodeName: string;
  nodeLabel?: string | null;
  format: ExportFormat | string;
  status: ExportStatus | string;
  shardCount: number;
  createdAt: string;
  lastDownloadAt?: string | null;
  crcStatus: ExportCrcStatus | string;
  expired: boolean;
  errorMsg?: string | null;
}

export interface ExportTaskPage {
  total: number;
  page: number;
  pageSize: number;
  records: ExportTaskRecord[];
}

export interface ExportManifestFile {
  fileName: string;
  size: number;
  etag?: string | null;
  crc32?: string | null;
}

export interface ExportManifest {
  checksumReady: boolean;
  exportTaskId: string | number;
  fileList: ExportManifestFile[];
}

export interface ExportDownloadFile {
  fileName: string;
  url: string;
  size: number;
}

export interface ExportDownloadInfo {
  manifest: ExportManifest;
  files: ExportDownloadFile[];
}

export interface CreateExportTaskResult {
  id: string;
  status: string;
}

function normalizeTask(raw: Record<string, unknown>): ExportTaskRecord {
  const str = (v: unknown, fallback = '') => (v == null ? fallback : String(v));
  return {
    id: str(raw.id),
    flowId: str(raw.flowId ?? raw.flow_id),
    flowName: str(raw.flowName ?? raw.flow_name, '未命名任务'),
    nodeId: str(raw.nodeId ?? raw.node_id),
    nodeName: str(raw.nodeName ?? raw.node_name, '未命名节点'),
    nodeLabel: raw.nodeLabel == null ? (raw.node_label == null ? null : String(raw.node_label)) : String(raw.nodeLabel),
    format: str(raw.format),
    status: str(raw.status, 'INIT'),
    shardCount: Number(raw.shardCount ?? raw.shard_count ?? 0) || 0,
    createdAt: str(raw.createdAt ?? raw.created_at),
    lastDownloadAt:
      raw.lastDownloadAt == null
        ? raw.last_download_at == null
          ? null
          : String(raw.last_download_at)
        : String(raw.lastDownloadAt),
    crcStatus: str(raw.crcStatus ?? raw.crc_status, 'NONE'),
    expired: Boolean(raw.expired),
    errorMsg: raw.errorMsg == null ? (raw.error_msg == null ? null : String(raw.error_msg)) : String(raw.errorMsg),
  };
}

/** 契约 §1：节点导出资格。 */
export async function getExportEligibility(
  flowId: string,
  nodeId: string,
): Promise<ExportEligibility> {
  if (USE_MOCK) return exportMock.eligibility(flowId, nodeId);
  const raw = (await http.get('/export/eligibility', {
    params: { flowId, nodeId },
  })) as unknown as Record<string, unknown>;
  return {
    eligible: Boolean(raw?.eligible),
    reason: raw?.reason == null ? null : String(raw.reason),
    targetTable: raw?.targetTable == null ? null : String(raw.targetTable),
    lastRunStatus: raw?.lastRunStatus == null ? null : String(raw.lastRunStatus),
  };
}

/** 契约 §2：提交整表导出。 */
export async function createExportTask(
  flowId: string,
  nodeId: string,
  format: ExportFormat,
): Promise<CreateExportTaskResult> {
  if (USE_MOCK) return exportMock.create(flowId, nodeId, format);
  const raw = (await http.post('/export/tasks', { flowId, nodeId, format })) as unknown as Record<
    string,
    unknown
  >;
  return { id: String(raw?.id ?? ''), status: String(raw?.status ?? 'INIT') };
}

/** 契约 §3：导出任务分页列表。 */
export async function listExportTasks(params: {
  page?: number;
  pageSize?: number;
  keyword?: string;
}): Promise<ExportTaskPage> {
  if (USE_MOCK) return exportMock.list(params);
  const raw = (await http.get('/export/tasks', {
    params: {
      page: params.page ?? 1,
      pageSize: params.pageSize ?? 10,
      keyword: params.keyword || undefined,
    },
  })) as unknown as Record<string, unknown>;
  const records = Array.isArray(raw?.records) ? (raw.records as Record<string, unknown>[]) : [];
  return {
    total: Number(raw?.total ?? records.length) || 0,
    page: Number(raw?.page ?? params.page ?? 1) || 1,
    pageSize: Number(raw?.pageSize ?? params.pageSize ?? 10) || 10,
    records: records.map(normalizeTask),
  };
}

/** 契约 §4：多文件下载清单（分片预签名 URL）。 */
export async function getExportDownloadInfo(id: string): Promise<ExportDownloadInfo> {
  if (USE_MOCK) return exportMock.downloadInfo(id);
  const raw = (await http.get(`/export/tasks/${id}/download-info`)) as unknown as Record<
    string,
    unknown
  >;
  const manifestRaw = (raw?.manifest || {}) as Record<string, unknown>;
  const fileListRaw = Array.isArray(manifestRaw.fileList)
    ? (manifestRaw.fileList as Record<string, unknown>[])
    : [];
  const filesRaw = Array.isArray(raw?.files) ? (raw.files as Record<string, unknown>[]) : [];
  return {
    manifest: {
      checksumReady: Boolean(manifestRaw.checksumReady),
      exportTaskId: (manifestRaw.exportTaskId as string | number) ?? id,
      fileList: fileListRaw.map((f) => ({
        fileName: String(f.fileName ?? ''),
        size: Number(f.size ?? 0) || 0,
        etag: f.etag == null ? null : String(f.etag),
        crc32: f.crc32 == null ? null : String(f.crc32),
      })),
    },
    files: filesRaw.map((f) => ({
      fileName: String(f.fileName ?? ''),
      url: String(f.url ?? ''),
      size: Number(f.size ?? 0) || 0,
    })),
  };
}

/** 契约 §5：生成 CRC 校验清单（RUNNING 时后端返回 409）。 */
export async function triggerExportCrc(id: string): Promise<{ status: string }> {
  if (USE_MOCK) return exportMock.crc(id);
  const raw = (await http.post(`/export/tasks/${id}/crc`)) as unknown as Record<string, unknown>;
  return { status: String(raw?.status ?? 'CRC_RUNNING') };
}

/** 契约 §6：单条导出任务。 */
export async function getExportTask(id: string): Promise<ExportTaskRecord> {
  if (USE_MOCK) return exportMock.get(id);
  const raw = (await http.get(`/export/tasks/${id}`)) as unknown as Record<string, unknown>;
  return normalizeTask(raw || {});
}

/** 超过 7 天 / 后端 410 EXPORT_EXPIRED。 */
export function isExportExpiredError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.httpStatus === 410) return true;
  const code = String(error.code ?? '');
  if (code.toUpperCase().includes('EXPORT_EXPIRED')) return true;
  return /EXPORT_EXPIRED/i.test(error.message || '');
}
