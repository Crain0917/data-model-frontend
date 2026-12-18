import { useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { DatabaseOutlined, WarningFilled } from '@ant-design/icons';
import type { FlowNode } from '../../../types';
import RunBadge from './RunBadge';
import NodeRows from './NodeRows';
import NodeExportButton from './NodeExportButton';

export default function SourceNode({ id, data, selected }: NodeProps<FlowNode>) {
  const cfg = data.config as { tableName?: string; dataSourceName?: string };
  const [rowsOpen, setRowsOpen] = useState(false);
  return (
    <div className={`flow-node${selected ? ' is-selected' : ''}`}>
      <div className={`source-node node-cat--source${selected ? ' selected' : ''}`}>
        <div className="node-icon">
          <DatabaseOutlined />
        </div>
        <div className="n-name">{data.label || cfg.tableName}</div>
        <div className="n-sub">{cfg.dataSourceName || '数据表'}</div>
      </div>
      {data.warning ? (
        <span className="node-badge" title={data.warning}>
          <WarningFilled />
        </span>
      ) : null}
      <RunBadge
        status={data.runStatus}
        rows={data.runRows}
        progress={data.runProgress}
        expanded={rowsOpen}
        onToggle={() => setRowsOpen((open) => !open)}
      />
      <NodeRows status={data.runStatus} rows={data.runRows} visible={rowsOpen} />
      <NodeExportButton nodeId={id} />
      <Handle id="out" type="source" position={Position.Right} className="flow-handle" />
    </div>
  );
}
