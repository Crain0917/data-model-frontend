import { useState, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react';
import { Popover, Progress, Tooltip } from 'antd';
import { CheckCircleFilled, CloseCircleFilled, LoadingOutlined, MinusCircleFilled } from '@ant-design/icons';
import type { FlowNodeData } from '../../../types';

const TEXT: Record<string, string> = {
  RUNNING: '执行中',
  SUCCESS: '执行成功',
  FAILED: '执行失败',
  SKIPPED: '已跳过',
};

function formatRows(rows?: number | null): string | null {
  return typeof rows === 'number' && Number.isFinite(rows) ? Math.round(rows).toLocaleString('en-US') : null;
}

interface SyncProgress {
  loaded: number;
  total: number | null;
}

/** 运行中 source 节点的同步进度：已同步行数 + 已知总数时的百分比。 */
function SyncProgressContent({ progress }: { progress: SyncProgress }) {
  const loadedText = formatRows(progress.loaded) ?? '0';
  if (typeof progress.total !== 'number' || !Number.isFinite(progress.total)) {
    return (
      <div style={{ minWidth: 200, fontSize: 12.5 }}>
        已同步 {loadedText} 行，正在统计总数…
      </div>
    );
  }
  const total = progress.total;
  const percent =
    total > 0 ? Math.max(0, Math.min(100, Math.round((progress.loaded / total) * 100))) : 100;
  return (
    <div style={{ minWidth: 200 }}>
      <Progress
        percent={percent}
        size="small"
        status={percent >= 100 ? 'success' : 'active'}
        style={{ marginBottom: 2 }}
      />
      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
        已同步 {loadedText} / {formatRows(total)} 行
      </div>
    </div>
  );
}

export default function RunBadge({
  status,
  rows,
  expanded = false,
  onToggle,
  progress,
}: {
  status?: FlowNodeData['runStatus'];
  rows?: number | null;
  expanded?: boolean;
  onToggle?: () => void;
  /** 运行中 source 节点的同步进度；无进度时保持原“执行中”徽标。 */
  progress?: SyncProgress | null;
}) {
  const [progressOpen, setProgressOpen] = useState(false);
  if (!status) return null;
  const icon =
    status === 'RUNNING' ? (
      <LoadingOutlined spin />
    ) : status === 'SUCCESS' ? (
      <CheckCircleFilled />
    ) : status === 'FAILED' ? (
      <CloseCircleFilled />
    ) : (
      <MinusCircleFilled />
    );

  if (status === 'RUNNING') {
    if (!progress) {
      return (
        <span className={`run-badge run-badge--${status.toLowerCase()}`} title={TEXT[status]}>
          {icon}
        </span>
      );
    }
    // 点击只负责阻止选中节点；开合交给 Popover 自身的 click 触发，保证点外部可关闭。
    const stop = (e: SyntheticEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const handleKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        stop(e);
        e.currentTarget.click();
      }
    };
    const loadedText = formatRows(progress.loaded) ?? '0';
    return (
      <Popover
        open={progressOpen}
        onOpenChange={setProgressOpen}
        trigger="click"
        title="同步进度"
        content={<SyncProgressContent progress={progress} />}
        placement="right"
        destroyOnHidden
      >
        <span
          className="run-badge run-badge--running run-badge--clickable nodrag"
          role="button"
          tabIndex={0}
          title="点击查看同步进度"
          aria-label={`执行中，已同步 ${loadedText} 行，点击查看同步进度`}
          aria-expanded={progressOpen}
          onClick={stop}
          onPointerDown={stop}
          onKeyDown={handleKeyDown}
        >
          {icon}
        </span>
      </Popover>
    );
  }

  if (status !== 'SUCCESS') {
    return (
      <span className={`run-badge run-badge--${status.toLowerCase()}`} title={TEXT[status]}>
        {icon}
      </span>
    );
  }

  const rowsText = formatRows(rows);
  const tooltip = rowsText === null ? '执行成功' : `执行成功，数据量：${rowsText} 行`;
  const canToggle = rowsText !== null && Boolean(onToggle);

  const toggle = (e: SyntheticEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onToggle?.();
  };
  const handleClick = canToggle ? (e: MouseEvent<HTMLSpanElement>) => toggle(e) : undefined;
  const handlePointerDown = canToggle ? (e: SyntheticEvent) => e.stopPropagation() : undefined;
  const handleKeyDown = canToggle
    ? (e: KeyboardEvent<HTMLSpanElement>) => {
        if (e.key === 'Enter' || e.key === ' ') toggle(e);
      }
    : undefined;

  return (
    <Tooltip title={tooltip}>
      <span
        className={`run-badge run-badge--success${canToggle ? ' run-badge--clickable nodrag' : ''}`}
        role={canToggle ? 'button' : undefined}
        tabIndex={canToggle ? 0 : undefined}
        aria-label={canToggle ? `${tooltip}，点击${expanded ? '收起' : '展开'}数据量` : undefined}
        aria-expanded={canToggle ? expanded : undefined}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
      >
        {icon}
      </span>
    </Tooltip>
  );
}