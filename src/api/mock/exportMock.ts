import { ApiError } from '../http';
import type {
  CreateExportTaskResult,
  ExportDownloadInfo,
  ExportEligibility,
  ExportFormat,
  ExportSqlInfo,
  ExportTaskPage,
  ExportTaskRecord,
} from '../export';

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function fmt(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function ago(ms: number) {
  return new Date(Date.now() - ms);
}

const DAY = 24 * 60 * 60 * 1000;

interface MockMeta {
  exportStartedAt?: number;
  autoProgress?: boolean;
  crcStartedAt?: number;
}

const meta = new Map<string, MockMeta>();

let seq = 1005;

function makeFiles(task: ExportTaskRecord) {
  const count = Math.max(1, task.shardCount || 1);
  return Array.from({ length: count }, (_, i) => {
    const content = `mock shard ${i + 1}/${count} of export task ${task.id} (${task.format})\n`.repeat(
      120,
    );
    const size = new Blob([content]).size;
    return { fileName: `part-${String(i + 1).padStart(4, '0')}.${task.format === 'orc' ? 'orc' : task.format === 'parquet' ? 'parquet' : 'csv'}`, content, size };
  });
}

const tasks: ExportTaskRecord[] = [
  {
    id: '1001',
    flowId: '109',
    flowName: '订单清洗任务',
    nodeId: 'filter_1',
    nodeName: 'filter_1',
    nodeLabel: '订单清洗任务-订单过滤',
    format: 'parquet',
    status: 'DORIS_EXPORT_SUCCESS',
    progress: '100%',
    shardCount: 3,
    createdAt: fmt(ago(2 * DAY)),
    lastDownloadAt: fmt(ago(60 * 60 * 1000)),
    crcStatus: 'CRC_SUCCESS',
    expired: false,
    errorMsg: null,
  },
  {
    id: '1002',
    flowId: '130',
    flowName: '用户画像聚合',
    nodeId: 'group_by_1',
    nodeName: 'group_by_1',
    nodeLabel: '用户画像聚合-分组聚合',
    format: 'csv_with_names',
    separator: null,
    status: 'INIT',
    progress: '0%',
    shardCount: 0,
    createdAt: fmt(ago(30 * 1000)),
    lastDownloadAt: null,
    crcStatus: 'NONE',
    expired: false,
    errorMsg: null,
  },
  {
    id: '1003',
    flowId: '118',
    flowName: '日志明细导出',
    nodeId: 'convert_1',
    nodeName: 'convert_1',
    nodeLabel: '日志明细导出-类型转换',
    format: 'orc',
    status: 'DORIS_EXPORT_SUCCESS',
    progress: '100%',
    shardCount: 2,
    createdAt: fmt(ago(9 * DAY)),
    lastDownloadAt: fmt(ago(8 * DAY)),
    crcStatus: 'CRC_FAIL',
    expired: true,
    errorMsg: null,
  },
  {
    id: '1004',
    flowId: '112',
    flowName: '退款明细',
    nodeId: 'join_1',
    nodeName: 'join_1',
    nodeLabel: '退款明细-退款关联',
    format: 'csv',
    status: 'DORIS_EXPORT_FAILED',
    progress: null,
    shardCount: 0,
    createdAt: fmt(ago(55 * 60 * 1000)),
    lastDownloadAt: null,
    crcStatus: 'NONE',
    expired: false,
    errorMsg: 'Doris 导出失败：目标表不存在',
  },
  {
    id: '1005',
    flowId: '105',
    flowName: '渠道汇总',
    nodeId: 'union_1',
    nodeName: 'union_1',
    nodeLabel: '渠道汇总-渠道合并',
    format: 'csv_with_names_and_types',
    separator: ';',
    status: 'DORIS_EXPORT_SUCCESS',
    progress: '100%',
    shardCount: 5,
    createdAt: fmt(ago(DAY)),
    lastDownloadAt: null,
    crcStatus: 'CRC_FAIL',
    expired: false,
    errorMsg: null,
  },
];

meta.set('1002', { exportStartedAt: Date.now(), autoProgress: true });

function tick() {
  const now = Date.now();
  [...tasks].forEach((task) => {
    const info = meta.get(task.id);
    if (!info) return;
    if (info.autoProgress && info.exportStartedAt) {
      const age = now - info.exportStartedAt;
      if (task.status !== 'DORIS_EXPORT_SUCCESS') {
        if (age > 30_000) {
          task.status = 'DORIS_EXPORT_SUCCESS';
          task.progress = '100%';
          task.shardCount = 4;
          task.crcStatus = 'NONE';
        } else if (age > 4_000) {
          task.status = 'DORIS_EXPORTING';
          // 演示「运行中」进度：4s~30s 期间由 10% 递增到 75%，便于截取运行中样例。
          task.progress = `${Math.min(75, Math.round(age / 400))}%`;
        } else {
          task.status = 'INIT';
          task.progress = '0%';
        }
      }
    }
    if (task.crcStatus === 'CRC_RUNNING' && info.crcStartedAt) {
      if (now - info.crcStartedAt > 6_000) {
        task.crcStatus = 'CRC_SUCCESS';
        info.crcStartedAt = undefined;
      }
    }
  });
}

function cloneTask(task: ExportTaskRecord): ExportTaskRecord {
  return { ...task, expired: task.expired || Date.now() - new Date(task.createdAt).getTime() > 7 * DAY };
}

function compactStamp(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 14);
  if (digits.length < 14) return '20260101-000000';
  return `${digits.slice(0, 8)}-${digits.slice(8)}`;
}

/** 生成演示用导出 SQL；凭证按后端约定脱敏为 ******。 */
function buildExportSql(task: ExportTaskRecord): string {
  const table = `dm_${task.flowId}_${task.nodeId}`;
  const stamp = compactStamp(task.createdAt);
  const isCsv = ['csv', 'csv_with_names', 'csv_with_names_and_types'].includes(task.format);
  const separator = task.separator ?? ',';
  const lines = [
    `/* 导出任务 ${task.id} · ${task.flowName} / ${task.nodeLabel || task.nodeName} */`,
    `EXPORT TABLE \`doris_dm\`.\`${table}\``,
    `TO "s3://datamodel/export/${task.flowId}/${table}/${stamp}/${task.id}/"`,
    'PROPERTIES (',
    `  "format" = "${task.format}",`,
  ];
  if (isCsv) {
    lines.push(`  "column_separator" = "${separator}",`);
  }
  lines.push(
    '  "AWS_ACCESS_KEY" = "******",',
    '  "AWS_SECRET_KEY" = "******",',
    '  "s3.endpoint" = "http://silo:9790"',
    ');',
  );
  return lines.join('\n');
}

export const exportMock = {
  async eligibility(flowId: string, nodeId: string): Promise<ExportEligibility> {
    if (nodeId === 'node_2') {
      return {
        eligible: false,
        reason: '节点需执行成功后才能导出',
        targetTable: null,
        lastRunStatus: 'FAILED',
      };
    }
    return {
      eligible: true,
      reason: null,
      targetTable: `doris_dm.dm_${flowId}_${nodeId}`.slice(0, 64),
      lastRunStatus: 'SUCCESS',
    };
  },

  async create(
    flowId: string,
    nodeId: string,
    format: ExportFormat,
    separator?: string | null,
  ): Promise<CreateExportTaskResult> {
    seq += 1;
    const id = String(seq);
    const nodeName = `${nodeId}_mock`;
    tasks.unshift({
      id,
      flowId,
      flowName: `Mock 任务 ${flowId}`,
      nodeId,
      nodeName,
      nodeLabel: `Mock 任务 ${flowId}-${nodeName}`,
      format,
      separator: separator ?? null,
      status: 'INIT',
      progress: '0%',
      shardCount: 0,
      createdAt: fmt(new Date()),
      lastDownloadAt: null,
      crcStatus: 'NONE',
      expired: false,
      errorMsg: null,
    });
    meta.set(id, { exportStartedAt: Date.now(), autoProgress: true });
    return { id, status: 'INIT' };
  },

  async list(params: {
    page?: number;
    pageSize?: number;
    keyword?: string;
  }): Promise<ExportTaskPage> {
    tick();
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 10;
    const keyword = (params.keyword || '').trim().toLowerCase();
    const filtered = tasks
      .filter((task) =>
        keyword
          ? [task.flowId, task.flowName, task.id, task.nodeName, task.nodeLabel || '']
              .join(' ')
              .toLowerCase()
              .includes(keyword)
          : true,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = (page - 1) * pageSize;
    return {
      total: filtered.length,
      page,
      pageSize,
      records: filtered.slice(start, start + pageSize).map(cloneTask),
    };
  },

  async downloadInfo(id: string): Promise<ExportDownloadInfo> {
    tick();
    const task = tasks.find((t) => t.id === id);
    if (!task) throw new ApiError('导出任务不存在', 404, null, 404);
    if (task.expired || Date.now() - new Date(task.createdAt).getTime() > 7 * DAY) {
      throw new ApiError('超过7天的任务需要重新下载', -1, { code: 'EXPORT_EXPIRED' }, 410);
    }
    if (task.status !== 'DORIS_EXPORT_SUCCESS') {
      throw new ApiError('文件尚未生成，请等待导出完成', 4009, null, 409);
    }
    const files = makeFiles(task);
    return {
      manifest: {
        checksumReady: task.crcStatus === 'CRC_SUCCESS',
        exportTaskId: task.id,
        fileList: files.map((f, i) => ({
          fileName: f.fileName,
          size: f.size,
          etag: `mock-etag-${i}`,
          crc32: `mock-crc-${i}`,
        })),
      },
      files: files.map((f) => ({
        fileName: f.fileName,
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(f.content)}`,
        size: f.size,
      })),
    };
  },

  async sql(id: string): Promise<ExportSqlInfo> {
    tick();
    const task = tasks.find((t) => t.id === id);
    if (!task) throw new ApiError('导出任务不存在', 404, null, 404);
    return {
      taskId: task.id,
      format: task.format,
      separator: task.separator ?? null,
      sql: buildExportSql(task),
    };
  },

  async crc(id: string): Promise<{ status: string }> {
    tick();
    const task = tasks.find((t) => t.id === id);
    if (!task) throw new ApiError('导出任务不存在', 404, null, 404);
    if (task.crcStatus === 'CRC_RUNNING') {
      throw new ApiError('CRC 校验正在进行中', 409, null, 409);
    }
    if (task.status !== 'DORIS_EXPORT_SUCCESS') {
      throw new ApiError('仅导出成功的任务可生成 CRC', 4009, null, 409);
    }
    task.crcStatus = 'CRC_RUNNING';
    meta.set(id, { ...(meta.get(id) || {}), crcStartedAt: Date.now() });
    return { status: 'CRC_RUNNING' };
  },

  async get(id: string): Promise<ExportTaskRecord> {
    tick();
    const task = tasks.find((t) => t.id === id);
    if (!task) throw new ApiError('导出任务不存在', 404, null, 404);
    return cloneTask(task);
  },
};
