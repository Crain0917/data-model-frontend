import { useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { WarningFilled } from '@ant-design/icons';
import type { FlowNode } from '../../../types';
import { NODE_META, nodeCategoryClass } from '../../../utils/nodeMeta';
import RunBadge from './RunBadge';
import NodeRows from './NodeRows';
import NodeExportButton from './NodeExportButton';

/**
 * 所有加工算子统一为 96×96 圆形，颜色由类别 CSS 变量驱动（旧流程也按 kind 生效）。
 * Join 保留 L（上）/ R（下）两个输入 Handle。
 */
export default function TransformNode({ id, data, selected }: NodeProps<FlowNode>) {
  const meta = NODE_META[data.kind];
  const isJoin = data.kind === 'join';
  const [rowsOpen, setRowsOpen] = useState(false);
  return (
    <div className={`flow-node ${nodeCategoryClass(data.kind)}${selected ? ' is-selected' : ''}`}>
      <div className="node-circle" title={data.label}>
        <div className="cat-icon">{meta.icon}</div>
        <div className="cat-name">{data.label}</div>
        <div className="cat-kind">{meta.enLabel}</div>

        {isJoin ? (
          <>
            <Handle id="in-0" type="target" position={Position.Top} className="flow-handle flow-handle--l" />
            <span className="handle-label" style={{ top: -17, left: '50%', transform: 'translateX(-50%)' }}>
              L
            </span>
            <Handle id="in-1" type="target" position={Position.Bottom} className="flow-handle flow-handle--r" />
            <span className="handle-label" style={{ bottom: -17, left: '50%', transform: 'translateX(-50%)' }}>
              R
            </span>
          </>
        ) : (
          <Handle id="in-0" type="target" position={Position.Left} className="flow-handle" />
        )}
        <Handle id="out" type="source" position={Position.Right} className="flow-handle" />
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
      <NodeExportButton nodeId={id} />
    </div>
  );
}