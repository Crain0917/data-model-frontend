import { Tooltip } from 'antd';
import { ArrowLeftOutlined, ArrowRightOutlined } from '@ant-design/icons';
import type { FlowNodeKind } from '../../types';
import { NODE_GROUPS, NODE_META, PALETTE_ROWS, type PaletteGroup } from '../../utils/nodeMeta';

export default function NodePalette({ onAdd }: { onAdd: (kind: FlowNodeKind) => void }) {
  const renderGroup = (group: PaletteGroup) => {
    const rtl = group.direction === 'rtl';
    return (
      <div className={`palette-group${rtl ? ' reverse' : ''}`} key={group.key}>
        <div className="palette-group-head">
          <span>{group.label}</span>
          <span className="palette-group-dir" title={rtl ? '算子从右往左排列' : '算子从左往右排列'}>
            {rtl ? <ArrowLeftOutlined /> : <ArrowRightOutlined />}
          </span>
        </div>
        <div className="palette-group-items">
          {group.kinds.map((kind) => {
            const meta = NODE_META[kind];
            return (
              <Tooltip key={kind} title={meta.desc} placement="bottom">
                <div
                  className="palette-item"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-flow-node', kind);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => onAdd(kind)}
                >
                  <span className="palette-icon" style={{ background: `${meta.tint}1f`, color: meta.tint }}>
                    {meta.icon}
                  </span>
                  <span>{meta.label}</span>
                </div>
              </Tooltip>
            );
          })}
        </div>
      </div>
    );
  };

  const byKey = new Map(NODE_GROUPS.map((g) => [g.key, g]));

  return (
    <div className="node-palette">
      <div className="palette-groups">
        {PALETTE_ROWS.map((row) => {
          const left = byKey.get(row.left);
          const right = row.right ? byKey.get(row.right) : undefined;
          return (
            <div className="palette-row" key={row.left}>
              <div className="palette-row-left">{left ? renderGroup(left) : null}</div>
              {right ? <div className="palette-row-right">{renderGroup(right)}</div> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
