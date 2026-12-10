import type { KeyboardEvent, MouseEvent, SyntheticEvent } from 'react';
import { Tooltip } from 'antd';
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

export default function RunBadge({
  status,
  rows,
  expanded = false,
  onToggle,
}: {
  status?: FlowNodeData['runStatus'];
  rows?: number | null;
  expanded?: boolean;
  onToggle?: () => void;
}) {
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