import type { FlowNodeData } from '../../../types';

/** 节点执行成功后展示的数据条数（千分位），绝对定位在节点框正下方。默认隐藏，由成功角标点击展开。 */
export default function NodeRows({
  status,
  rows,
  visible = false,
}: {
  status?: FlowNodeData['runStatus'];
  rows?: number | null;
  visible?: boolean;
}) {
  if (!visible || status !== 'SUCCESS' || typeof rows !== 'number' || !Number.isFinite(rows)) return null;
  return <span className="node-rows">{Math.round(rows).toLocaleString('en-US')} 行</span>;
}