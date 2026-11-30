import { ExportOutlined } from '@ant-design/icons';
import { useNodeExport } from '../ExportContext';

/**
 * 画布节点悬浮导出按钮：仅非 sink 节点渲染。
 * 使用 nodrag 与事件拦截，避免触发节点拖拽与选中。
 */
export default function NodeExportButton({ nodeId }: { nodeId: string }) {
  const action = useNodeExport();
  if (!action) return null;
  return (
    <button
      type="button"
      className="node-export nodrag"
      title="导出该节点数据"
      aria-label="导出该节点数据"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        action.onExport(nodeId);
      }}
    >
      <ExportOutlined />
    </button>
  );
}
