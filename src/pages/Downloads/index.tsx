import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  App,
  Button,
  Input,
  Modal,
  Progress,
  Spin,
  Table,
  Tooltip,
  type TableColumnsType,
} from 'antd';
import {
  CheckCircleFilled,
  CloseCircleFilled,
  CloudDownloadOutlined,
  CodeOutlined,
  CopyOutlined,
  DownloadOutlined,
  ExclamationCircleFilled,
  FileProtectOutlined,
  LoadingOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SyncOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  getExportDownloadInfo,
  getExportSql,
  isCsvExportFormat,
  isExportExpiredError,
  listExportTasks,
  triggerExportCrc,
  type ExportSqlInfo,
  type ExportTaskRecord,
} from '../../api/export';
import { ApiError } from '../../api/http';
import {
  buildManifestTarget,
  mergeDownloadTargets,
  pickDownloadDirectory,
  runExportDownload,
  supportsDirectoryPicker,
  type DownloadHandle,
  type DownloadProgress,
  type FsDirHandle,
} from '../../utils/download';
import EmptyState from '../../components/EmptyState';

const EXPIRY_DAYS = 7;

const EXPORT_STATUS: Record<string, { text: string; cls: string; spin?: boolean }> = {
  INIT: { text: '排队中', cls: '' },
  DORIS_EXPORTING: { text: '导出中', cls: 'chip--info', spin: true },
  DORIS_EXPORT_SUCCESS: { text: '成功', cls: 'chip--success' },
  DORIS_EXPORT_FAILED: { text: '失败', cls: 'chip--danger' },
};

interface DownloadPanelState {
  task: ExportTaskRecord;
  phase: 'preparing' | 'running' | 'done' | 'error' | 'canceled';
  progress: DownloadProgress | null;
  error?: string;
}

function formatBytes(value?: number | null): string {
  if (value == null || !Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(size >= 100 ? 0 : size >= 10 ? 1 : 2)} ${units[index]}`;
}

function formatTime(value?: string | null): string {
  if (!value) return '—';
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : value;
}

function isExpired(task: ExportTaskRecord): boolean {
  if (task.expired) return true;
  if (!task.createdAt) return false;
  const created = dayjs(task.createdAt);
  if (!created.isValid()) return false;
  return dayjs().diff(created, 'day', true) > EXPIRY_DAYS;
}

function isExportRunning(task: ExportTaskRecord) {
  return task.status === 'INIT' || task.status === 'DORIS_EXPORTING';
}

function isCrcRunning(task: ExportTaskRecord) {
  return task.crcStatus === 'CRC_RUNNING';
}

function describeSeparator(value?: string | null): string {
  if (value == null || value === '') return '默认逗号（,）';
  if (value === '\\t') return '制表符（\\t）';
  if (value === ',') return '逗号（,）';
  return value;
}

interface SqlModalState {
  task: ExportTaskRecord;
  loading: boolean;
  error?: string;
  info?: ExportSqlInfo;
}

function ExportStatusChip({ task }: { task: ExportTaskRecord }) {
  const meta = EXPORT_STATUS[task.status] || { text: task.status || '未知', cls: '' };
  return (
    <span className={`chip ${meta.cls}`} title={task.errorMsg || undefined}>
      {meta.spin ? <LoadingOutlined /> : null}
      {meta.text}
    </span>
  );
}

export default function DownloadsPage() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const [tasks, setTasks] = useState<ExportTaskRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState({ page: 1, pageSize: 10, keyword: '' });
  const [keywordInput, setKeywordInput] = useState('');
  const [panel, setPanel] = useState<DownloadPanelState | null>(null);
  const [sqlModal, setSqlModal] = useState<SqlModalState | null>(null);
  const handleRef = useRef<DownloadHandle | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const result = await listExportTasks(query);
        setTasks(result.records);
        setTotal(result.total);
      } catch (e) {
        if (!silent) message.error((e as Error).message || '导出任务加载失败');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [query, message],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const needsPoll = useMemo(
    () => tasks.some((t) => isExportRunning(t) || isCrcRunning(t)),
    [tasks],
  );

  // 有导出/CRC 进行中时每 5 秒静默刷新；离开页面即停止
  useEffect(() => {
    if (!needsPoll) return undefined;
    const timer = window.setTimeout(() => {
      void load(true);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [needsPoll, tasks, load]);

  useEffect(
    () => () => {
      handleRef.current?.cancel();
      handleRef.current = null;
    },
    [],
  );

  const runDownload = useCallback(
    async (task: ExportTaskRecord, dir: FsDirHandle | null) => {
      setPanel({ task, phase: 'preparing', progress: null });
      try {
        const info = await getExportDownloadInfo(task.id);
        // 清单声明校验文件已就绪时，列表同步显示「CRC 已生成」
        if (info.manifest?.checksumReady) {
          setTasks((prev) =>
            prev.map((t) =>
              t.id === task.id && t.crcStatus !== 'CRC_SUCCESS'
                ? { ...t, crcStatus: 'CRC_SUCCESS' }
                : t,
            ),
          );
        }
        if (!info.files?.length) {
          message.warning('该导出任务没有可下载的文件');
          setPanel(null);
          return;
        }
        const targets = mergeDownloadTargets(info);
        const withManifest = Boolean(info.manifest?.checksumReady);
        if (withManifest) {
          const manifestTarget = buildManifestTarget(info.manifest);
          if (manifestTarget) targets.push(manifestTarget);
        }
        setPanel({ task, phase: 'running', progress: null });
        const handle = runExportDownload(targets, {
          dir,
          concurrency: 4,
          onProgress: (progress: DownloadProgress) => {
            setPanel((prev) =>
              prev
                ? {
                    ...prev,
                    progress,
                    phase:
                      progress.status === 'done'
                        ? 'done'
                        : progress.status === 'error'
                          ? 'error'
                          : progress.status === 'canceled'
                            ? 'canceled'
                            : 'running',
                    error: progress.error,
                  }
                : prev,
            );
          },
        });
        handleRef.current = handle;
        try {
          await handle.promise;
          message.success(withManifest ? '分片与校验清单下载完成' : '文件下载完成');
        } finally {
          handleRef.current = null;
        }
        void load(true);
      } catch (e) {
        if (isExportExpiredError(e)) {
          message.error('超过7天的任务需要重新下载');
          setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, expired: true } : t)));
          setPanel((prev) =>
            prev
              ? { ...prev, phase: 'error', error: '超过7天的任务需要重新下载' }
              : prev,
          );
          return;
        }
        const text = (e as Error).message || '下载失败';
        message.error(text);
        setPanel((prev) => (prev ? { ...prev, phase: 'error', error: text } : prev));
      }
    },
    [load, message],
  );

  const startDownload = useCallback(
    async (task: ExportTaskRecord) => {
      if (handleRef.current) {
        message.warning('已有下载任务进行中，请等待完成或取消');
        return;
      }
      if (isCrcRunning(task)) {
        message.warning('CRC 生成中，完成后可下载');
        return;
      }
      if (isExpired(task)) {
        message.warning('超过7天的任务需要重新下载');
        return;
      }
      let dir: FsDirHandle | null = null;
      if (supportsDirectoryPicker()) {
        try {
          // 目录选择必须在点击手势内完成
          dir = await pickDownloadDirectory();
        } catch (e) {
          if ((e as DOMException)?.name === 'AbortError') return;
          message.warning('无法选择保存目录，已改用浏览器默认下载');
          dir = null;
        }
      }
      await runDownload(task, dir);
    },
    [message, runDownload],
  );

  const closePanel = () => {
    if (panel?.phase === 'running' || panel?.phase === 'preparing') {
      handleRef.current?.cancel();
      handleRef.current = null;
    }
    setPanel(null);
  };

  const ensureCrc = (task: ExportTaskRecord) => {
    const retry = task.crcStatus === 'CRC_FAIL';
    modal.confirm({
      title: retry ? '重新生成 CRC 校验清单' : '生成 CRC 校验清单',
      icon: <ExclamationCircleFilled style={{ color: 'var(--warning)' }} />,
      width: 460,
      okText: retry ? '重新生成' : '开始生成',
      cancelText: '取消',
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.8 }}>
          <p style={{ margin: '0 0 8px' }}>
            该动作会全量读取分片，产生 Silo 读取流量，大文件耗时较长。
          </p>
          <div className="soft-label">
            任务：{task.flowName} / {task.nodeLabel || task.nodeName}
          </div>
          {retry ? (
            <div className="soft-label" style={{ color: 'var(--danger)', marginTop: 4 }}>
              上次 CRC 校验失败，可重新触发。
            </div>
          ) : null}
        </div>
      ),
      onOk: async () => {
        try {
          await triggerExportCrc(task.id);
          message.success('CRC 校验已开始');
          setTasks((prev) =>
            prev.map((t) => (t.id === task.id ? { ...t, crcStatus: 'CRC_RUNNING' } : t)),
          );
        } catch (e) {
          const conflict =
            (e instanceof ApiError && (e.httpStatus === 409 || Number(e.code) === 409)) ||
            (e as { httpStatus?: number })?.httpStatus === 409;
          if (conflict) {
            message.info('CRC 校验正在进行中');
            setTasks((prev) =>
              prev.map((t) => (t.id === task.id ? { ...t, crcStatus: 'CRC_RUNNING' } : t)),
            );
            return;
          }
          message.error((e as Error).message || 'CRC 生成失败');
        }
      },
    });
  };

  const openExportSql = useCallback(async (task: ExportTaskRecord) => {
    setSqlModal({ task, loading: true });
    try {
      const info = await getExportSql(task.id);
      setSqlModal((prev) =>
        prev && prev.task.id === task.id ? { ...prev, loading: false, error: undefined, info } : prev,
      );
    } catch (e) {
      const error = (e as Error).message || '导出 SQL 获取失败';
      setSqlModal((prev) =>
        prev && prev.task.id === task.id ? { ...prev, loading: false, info: undefined, error } : prev,
      );
    }
  }, []);

  const copySql = async () => {
    const sql = sqlModal?.info?.sql;
    if (!sql) return;
    try {
      await navigator.clipboard.writeText(sql);
      message.success('已复制导出 SQL');
    } catch {
      message.error('复制失败，请手动选择后复制');
    }
  };

  const onSearch = (value: string) => {
    setQuery((prev) => ({ ...prev, keyword: value.trim(), page: 1 }));
  };

  const columns: TableColumnsType<ExportTaskRecord> = [
    {
      title: '任务id',
      dataIndex: 'flowId',
      width: 88,
      render: (value: string, record) => (
        <span className="mono dl-id" title={record.flowName}>
          {value || '—'}
        </span>
      ),
    },
    {
      title: '任务名称',
      dataIndex: 'flowName',
      width: 180,
      render: (value: string, record) => (
        <button
          type="button"
          className="dl-link"
          title={record.flowName}
          onClick={() => navigate(`/flow/${record.flowId}/editor`)}
        >
          {value || '—'}
        </button>
      ),
    },
    {
      title: '下载id',
      dataIndex: 'id',
      width: 150,
      render: (value: string, record) => (
        <div className="dl-id-cell">
          <span className="mono" title={value}>
            {value || '—'}
          </span>
          <ExportStatusChip task={record} />
        </div>
      ),
    },
    {
      title: '下载节点',
      dataIndex: 'nodeName',
      width: 260,
      render: (value: string, record) => {
        // nodeLabel 已由后端拼成 `${任务名称}-${节点信息名称}`，直接展示，避免重复拼接。
        const text =
          record.nodeLabel ||
          (record.flowName && value ? `${record.flowName}-${value}` : value || record.nodeId || '—');
        return (
          <span className="dl-node" title={text}>
            {text}
          </span>
        );
      },
    },
    {
      title: '生成进度',
      dataIndex: 'progress',
      width: 100,
      render: (value: string | null) =>
        value ? <span className="dl-gen-progress">{value}</span> : <span className="dl-muted">—</span>,
    },
    {
      title: '文件分片数量',
      dataIndex: 'shardCount',
      width: 108,
      align: 'right',
      render: (value: number) => <span className="dl-shard">{value ?? 0}</span>,
    },
    {
      title: '生成时间',
      dataIndex: 'createdAt',
      width: 196,
      render: (value: string, record) => (
        <span className="dl-time-cell">
          <span className="dl-time">{formatTime(value)}</span>
          {isExpired(record) ? <span className="chip chip--warning dl-expired">已过期</span> : null}
        </span>
      ),
    },
    {
      title: '下载时间',
      dataIndex: 'lastDownloadAt',
      width: 168,
      render: (value: string | null) =>
        value ? <span className="dl-time">{formatTime(value)}</span> : <span className="dl-muted">—</span>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 400,
      fixed: 'right',
      render: (_: unknown, record) => {
        const expired = isExpired(record);
        const success = record.status === 'DORIS_EXPORT_SUCCESS';
        const crcRunning = isCrcRunning(record);
        const downloadDisabled = expired || !success || crcRunning;
        const tip = expired
          ? '超过7天的任务需要重新下载'
          : crcRunning
            ? 'CRC 生成中，完成后可下载'
            : record.status === 'DORIS_EXPORT_FAILED'
              ? '导出失败，无法下载'
              : success
                ? record.crcStatus === 'CRC_FAIL'
                  ? '下载分片（CRC 校验失败，不含校验清单）'
                  : '并行下载全部分片'
                : '文件生成中，请稍候';
        const crcSuccess = record.crcStatus === 'CRC_SUCCESS';
        const crcDisabled = !success || record.crcStatus === 'CRC_RUNNING' || crcSuccess;
        const crcText =
          record.crcStatus === 'CRC_RUNNING'
            ? 'CRC 生成中'
            : crcSuccess
              ? '已生成CRC校验清单'
              : record.crcStatus === 'CRC_FAIL'
                ? '重新生成 CRC'
                : '生成 CRC 校验清单';
        return (
          <div className="dl-actions">
            <Tooltip title={tip}>
              <span className="dl-btn-wrap">
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<DownloadOutlined />}
                  disabled={downloadDisabled}
                  onClick={() => void startDownload(record)}
                >
                  下载
                </Button>
              </span>
            </Tooltip>
            {success ? (
              <Tooltip
                title={
                  crcSuccess
                    ? 'CRC 校验清单已生成'
                    : record.crcStatus === 'CRC_RUNNING'
                      ? 'CRC 校验进行中'
                      : '校验分片完整性（会产生读取流量）'
                }
              >
                <span className="dl-btn-wrap">
                  <Button
                    size="small"
                    className={crcSuccess ? 'dl-crc-ok-btn' : undefined}
                    icon={
                      record.crcStatus === 'CRC_RUNNING' ? <LoadingOutlined /> : <SafetyCertificateOutlined />
                    }
                    disabled={crcDisabled}
                    onClick={() => ensureCrc(record)}
                  >
                    {crcText}
                  </Button>
                </span>
              </Tooltip>
            ) : null}
            {record.crcStatus === 'CRC_FAIL' ? (
              <Tooltip title="上次 CRC 校验失败">
                <span className="dl-crc-fail">
                  <CloseCircleFilled />
                  失败
                </span>
              </Tooltip>
            ) : null}
            <Tooltip title="查看本次导出的 Doris SQL（凭证已脱敏）">
              <span className="dl-btn-wrap">
                <Button
                  size="small"
                  icon={<CodeOutlined />}
                  onClick={() => void openExportSql(record)}
                >
                  查看导出 SQL
                </Button>
              </span>
            </Tooltip>
          </div>
        );
      },
    },
  ];

  const panelPercent = (() => {
    const progress = panel?.progress;
    if (!progress) return 0;
    if (progress.totalBytes > 0) {
      return Math.min(100, Math.round((progress.receivedBytes / progress.totalBytes) * 100));
    }
    const done = progress.files.filter((f) => f.status === 'done').length;
    return progress.files.length ? Math.round((done / progress.files.length) * 100) : 0;
  })();

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            <CloudDownloadOutlined style={{ color: 'var(--color-primary)' }} />
            下载管理
          </h1>
          <p className="page-desc">
            查看算子整表导出任务，下载分片文件，或生成 CRC 校验清单验证完整性。
          </p>
        </div>
        <div className="toolbar">
          <Input.Search
            allowClear
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            onSearch={onSearch}
            prefix={<SearchOutlined style={{ color: 'var(--text-tertiary)' }} />}
            placeholder="搜索任务 / 节点"
            style={{ width: 260 }}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load(false)}>
            刷新
          </Button>
        </div>
      </div>

      <div className="card dl-card">
        <div className="dl-card-head">
          <span className="soft-label">共 {total} 条导出记录</span>
          {needsPoll ? (
            <span className="soft-label dl-polling">
              <SyncOutlined spin /> 有任务进行中，每 5 秒自动刷新
            </span>
          ) : null}
        </div>
        <Table<ExportTaskRecord>
          rowKey="id"
          size="middle"
          loading={loading}
          columns={columns}
          dataSource={tasks}
          scroll={{ x: 1650 }}
          pagination={{
            current: query.page,
            pageSize: query.pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (count) => `共 ${count} 条`,
            onChange: (page, pageSize) =>
              setQuery((prev) => ({ ...prev, page, pageSize: pageSize || prev.pageSize })),
          }}
          locale={{
            emptyText: (
              <EmptyState
                icon={<FileProtectOutlined />}
                title={query.keyword ? '没有匹配的导出任务' : '还没有导出任务'}
                text={
                  query.keyword
                    ? '换个关键字试试。'
                    : '在画布中点击非 Sink 节点的导出按钮，即可提交整表导出。'
                }
                action={
                  query.keyword ? (
                    <Button
                      onClick={() => {
                        setKeywordInput('');
                        setQuery((prev) => ({ ...prev, keyword: '', page: 1 }));
                      }}
                    >
                      清空搜索
                    </Button>
                  ) : (
                    <Button type="primary" onClick={() => navigate('/flow')}>
                      去任务管理
                    </Button>
                  )
                }
              />
            ),
          }}
        />
      </div>

      <Modal
        open={Boolean(panel)}
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <CloudDownloadOutlined style={{ color: 'var(--color-primary)' }} />
            下载文件
            {panel ? <span className="soft-label">{panel.task.flowName}</span> : null}
          </span>
        }
        width={720}
        onCancel={closePanel}
        maskClosable={false}
        footer={
          <div className="dl-modal-footer">
            {panel?.progress?.mode ? (
              <span className="soft-label">
                {panel.progress.mode === 'fsa'
                  ? `保存到目录「${panel.progress.savedToDir || '已选目录'}」`
                  : '浏览器默认下载（逐个文件）'}
              </span>
            ) : (
              <span />
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              {panel && (panel.phase === 'running' || panel.phase === 'preparing') ? (
                <Button danger onClick={() => handleRef.current?.cancel()}>
                  取消下载
                </Button>
              ) : (
                <>
                  {panel && (panel.phase === 'error' || panel.phase === 'canceled') ? (
                    <Button onClick={() => void startDownload(panel.task)}>重试</Button>
                  ) : null}
                  <Button type="primary" onClick={closePanel}>
                    关闭
                  </Button>
                </>
              )}
            </div>
          </div>
        }
      >
        {!panel ? null : panel.phase === 'preparing' || !panel.progress ? (
          <div className="dl-preparing">
            <Spin />
            <span>正在获取下载清单…</span>
          </div>
        ) : (
          <div className="dl-progress">
            {panel.error ? (
              <div className="dl-progress-error">
                <WarningOutlined /> {panel.error}
              </div>
            ) : null}
            <div className="dl-progress-overall">
              <div className="dl-progress-meta">
                <span>
                  总进度 {panelPercent}% · {formatBytes(panel.progress.receivedBytes)} /{' '}
                  {formatBytes(panel.progress.totalBytes)}
                </span>
                <span className="soft-label">{panel.progress.files.length} 个分片文件</span>
              </div>
              <Progress
                percent={panelPercent}
                status={
                  panel.phase === 'error'
                    ? 'exception'
                    : panel.phase === 'done'
                      ? 'success'
                      : panel.phase === 'canceled'
                        ? 'normal'
                        : 'active'
                }
                showInfo={false}
                strokeColor="var(--color-primary)"
              />
            </div>
            <div className="dl-file-list">
              {panel.progress.files.map((file) => {
                const percent =
                  file.size > 0
                    ? Math.min(100, Math.round((file.received / file.size) * 100))
                    : file.status === 'done'
                      ? 100
                      : 0;
                return (
                  <div className="dl-file-row" key={file.fileName}>
                    <span className="dl-file-icon">
                      {file.status === 'done' ? (
                        <CheckCircleFilled style={{ color: 'var(--success)' }} />
                      ) : file.status === 'error' ? (
                        <CloseCircleFilled style={{ color: 'var(--danger)' }} />
                      ) : file.status === 'downloading' ? (
                        <LoadingOutlined style={{ color: 'var(--color-primary)' }} />
                      ) : (
                        <FileProtectOutlined style={{ color: 'var(--text-tertiary)' }} />
                      )}
                    </span>
                    <div className="dl-file-main">
                      <div className="dl-file-top">
                        <span className="dl-file-name" title={file.fileName}>
                          {file.fileName}
                        </span>
                        <span className="dl-file-size">
                          {formatBytes(file.received)} / {formatBytes(file.size)}
                        </span>
                      </div>
                      <Progress
                        percent={percent}
                        size="small"
                        showInfo={false}
                        status={
                          file.status === 'error'
                            ? 'exception'
                            : file.status === 'done'
                              ? 'success'
                              : 'active'
                        }
                      />
                      {file.error ? <div className="dl-file-error">{file.error}</div> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(sqlModal)}
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <CodeOutlined style={{ color: 'var(--color-primary)' }} />
            查看导出 SQL
            {sqlModal ? (
              <span className="soft-label">
                {sqlModal.task.flowName} / {sqlModal.task.nodeLabel || sqlModal.task.nodeName}
              </span>
            ) : null}
          </span>
        }
        width={760}
        onCancel={() => setSqlModal(null)}
        footer={
          <div className="dl-modal-footer">
            <span className="soft-label">只读展示，密钥已脱敏为 ******</span>
            <div style={{ display: 'flex', gap: 8 }}>
              {sqlModal?.error ? (
                <Button
                  onClick={() => {
                    if (sqlModal) void openExportSql(sqlModal.task);
                  }}
                >
                  重新获取
                </Button>
              ) : null}
              <Button
                icon={<CopyOutlined />}
                disabled={!sqlModal?.info?.sql}
                onClick={() => void copySql()}
              >
                复制 SQL
              </Button>
              <Button type="primary" onClick={() => setSqlModal(null)}>
                关闭
              </Button>
            </div>
          </div>
        }
      >
        {sqlModal?.loading ? (
          <div className="dl-preparing">
            <Spin />
            <span>正在获取导出 SQL…</span>
          </div>
        ) : sqlModal?.error ? (
          <div className="dl-progress-error">
            <WarningOutlined /> {sqlModal.error}
          </div>
        ) : sqlModal?.info ? (
          <div className="export-sql-body">
            <div className="export-sql-meta">
              <span>
                格式：<b>{sqlModal.info.format || sqlModal.task.format}</b>
              </span>
              {isCsvExportFormat(sqlModal.info.format || sqlModal.task.format) ? (
                <span>
                  分隔符：<b>{describeSeparator(sqlModal.info.separator)}</b>
                </span>
              ) : null}
              <span className="soft-label">导出任务：{sqlModal.info.taskId}</span>
            </div>
            <pre className="sql-preview export-sql-pre">{sqlModal.info.sql}</pre>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
