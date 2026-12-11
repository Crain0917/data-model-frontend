import { useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ExportOutlined, WarningFilled } from '@ant-design/icons';
import type { FlowNode, SinkConfig } from '../../../types';
import { nodeCategoryClass } from '../../../utils/nodeMeta';
import RunBadge from './RunBadge';
import NodeRows from './NodeRows';

export default function SinkNode({ data, selected }: NodeProps<FlowNode>) {
  const cfg = data.config as Partial<SinkConfig>;
  const target = cfg.targetType && cfg.tableName
    ? `→ ${cfg.targetType}:${cfg.tableName}`
    : '未配置目标';
  const watermark = cfg.watermarkColumn
    ? `水位线：${cfg.watermarkColumn}`
    : '水位线：未设置';
  const [rowsOpen, setRowsOpen] = useState(false);
  return (
    <div className={`flow-node ${nodeCategoryClass('sink')}${selected ? ' is-selected' : ''}`}>
      <div className="node-circle node-circle--sink" title={`${data.label}\n${target}\n${watermark}`}>
        <div className="cat-icon">
          <ExportOutlined />
        </div>
        <div className="cat-name">{data.label}</div>
        <div className="cat-sub" title={target}>{target}</div>
      </div>
      {data.warning ? (
        <span className="node-badge" title={data.warning}>
          <WarningFilled />
        </span>
      ) : null}
      <RunBadge
        status={data.runStatus}
        rows={data.runRows}
        expanded={rowsOpen}
        onToggle={() => setRowsOpen((open) => !open)}
      />
      <NodeRows status={data.runStatus} rows={data.runRows} visible={rowsOpen} />
      <Handle id="in-0" type="target" position={Position.Left} className="flow-handle" />
    </div>
  );
}