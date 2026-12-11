import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  type Connection,
  type NodeChange,
  type NodeTypes,
  type EdgeTypes,
} from '@xyflow/react';
import { App, Button, Input, Modal, Radio } from 'antd';
import {
  CloudDownloadOutlined,
  DeleteOutlined,
  ThunderboltFilled,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { FlowEdge, FlowNode, FlowNodeKind } from '../../types';
import {
  CATEGORY_META,
  NODE_GROUPS,
  NODE_META,
  nodeAccent,
  type CategoryKey,
} from '../../utils/nodeMeta';
import { createNode } from '../../utils/dagUtils';
import { getHelperLines } from '../../utils/helperLines';
import { nodeWarning, validateConnection } from '../../utils/validation';
import { listColumns } from '../../api/datasource';
import { getAssetTable } from '../../api/asset';
import {
  EXPORT_FORMATS,
  createExportTask,
  getExportEligibility,
  isCsvExportFormat,
  type ExportEligibility,
  type ExportFormat,
} from '../../api/export';
import { useFlowStore } from './store';
import { ExportActionProvider } from './ExportContext';
import SourceNode from './nodes/SourceNode';
import TransformNode from './nodes/TransformNode';
import SinkNode from './nodes/SinkNode';
import NearEndEdge from './edges/NearEndEdge';
import NodePalette from './NodePalette';

/** CSV 分隔符快捷项；制表符按后端约定提交转义串 \t。 */
const SEPARATOR_SHORTCUTS = [
  { label: '逗号', value: ',' },
  { label: '制表符', value: '\\t' },
  { label: '竖线', value: '|' },
  { label: '分号', value: ';' },
];

function describeSeparator(value: string): string {
  if (value === '\\t') return '制表符（\\t）';
  if (value === ',') return '逗号（,）';
  return value;
}

/** 双击预览时忽略的热区：连线 Handle、执行角标、导出按钮、行数标签。 */
const PREVIEW_IGNORE_SELECTOR =
  '.react-flow__handle, .run-badge, .node-export, .node-rows, .node-badge';

interface AddMenuState {
  sourceId: string;
  x: number;
  y: number;
  groupKey: string | null;
}

/** 环形添加菜单：容器尺寸、两级圆形按钮直径与圆心大圆直径（360px 紧凑版）。 */
const RADIAL_SIZE = 360;
const RADIAL_CENTER = RADIAL_SIZE / 2;
/** 一级大类与二级算子的圆心都落在这个半径上。 */
const RADIAL_RING_R = 124;
const RADIAL_CATEGORY_D = 86;
const RADIAL_OP_D = 66;
/** 点开大类后圆心的大圆；返回玻璃小圆半径为其一半（直径 = 大圆半径）。 */
const RADIAL_HUB_SIZE = 132;
const RADIAL_BACK_SIZE = RADIAL_HUB_SIZE / 2;
/** 四大类按顺时针排布并落在节点正上、正右、正下、正左：关联聚合（上）→ 行列转换（右）→ 字段处理（下）→ 数据输出（左）。 */
const RADIAL_CATEGORIES: Array<{ key: CategoryKey; center: number }> = [
  { key: 'aggregate', center: -90 },
  { key: 'pivot', center: 0 },
  { key: 'field', center: 90 },
  { key: 'output', center: 180 },
];

function polarPoint(radius: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: RADIAL_CENTER + Math.cos(rad) * radius, y: RADIAL_CENTER + Math.sin(rad) * radius };
}

const nodeTypes: NodeTypes = {
  source: SourceNode,
  filter: TransformNode,
  convert: TransformNode,
  calculator: TransformNode,
  formula: TransformNode,
  replaceNull: TransformNode,
  sortRows: TransformNode,
  splitFields: TransformNode,
  splitFieldsToRows: TransformNode,
  valueMapper: TransformNode,
  uniqueRows: TransformNode,
  columnsToRows: TransformNode,
  rowsToColumns: TransformNode,
  replaceInString: TransformNode,
  llm: TransformNode,
  groupBy: TransformNode,
  join: TransformNode,
  union: TransformNode,
  sink: SinkNode,
};

/** 全画布统一使用近端缓弯连线：长主干水平直行，目标附近短距离平滑过渡。 */
const edgeTypes: EdgeTypes = {
  smart: NearEndEdge,
};

interface Props {
  flowId: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  fitSignal?: number;
}

interface HelperLineState {
  horizontal?: number;
  vertical?: number;
}

function HelperLinesRenderer({ horizontal, vertical }: HelperLineState) {
  const transform = useStore((s) => s.transform);
  if (horizontal === undefined && vertical === undefined) return null;
  return (
    <div
      className="helper-lines"
      style={{
        transform: `translate(${transform[0]}px, ${transform[1]}px) scale(${transform[2]})`,
      }}
    >
      {vertical !== undefined ? (
        <div className="helper-line helper-line--vertical" style={{ transform: `translateX(${vertical}px)` }} />
      ) : null}
      {horizontal !== undefined ? (
        <div className="helper-line helper-line--horizontal" style={{ transform: `translateY(${horizontal}px)` }} />
      ) : null}
    </div>
  );
}

function CanvasInner({ flowId, nodes, edges, fitSignal = 0 }: Props) {
  const { message, notification, modal } = App.useApp();
  const navigate = useNavigate();
  const { screenToFlowPosition, fitView } = useReactFlow();
  const onNodesChange = useFlowStore((s) => s.onNodesChange);
  const onEdgesChange = useFlowStore((s) => s.onEdgesChange);
  const connect = useFlowStore((s) => s.connect);
  const addNode = useFlowStore((s) => s.addNode);
  const removeNodes = useFlowStore((s) => s.removeNodes);
  const requestSelect = useFlowStore((s) => s.requestSelect);
  const requestPreview = useFlowStore((s) => s.requestPreview);
  const viewport = useFlowStore((s) => s.viewport);
  const setViewport = useFlowStore((s) => s.setViewport);
  const [dragOver, setDragOver] = useState(false);
  const [helperLines, setHelperLines] = useState<HelperLineState>({});
  const [ctrlActive, setCtrlActive] = useState(false);
  const helperLinesRef = useRef<HelperLineState>({});
  const ctrlRef = useRef(false);
  const dragChangeRef = useRef<Extract<NodeChange<FlowNode>, { type: 'position' }> | null>(null);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [exportTarget, setExportTarget] = useState<{ nodeId: string; label: string } | null>(null);
  const [exportEligibility, setExportEligibility] = useState<ExportEligibility | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('parquet');
  const [exportSeparator, setExportSeparator] = useState('');
  const [exportChecking, setExportChecking] = useState(false);
  const [exportSubmitting, setExportSubmitting] = useState(false);
  const [addMenu, setAddMenu] = useState<AddMenuState | null>(null);
  const addMenuRef = useRef<AddMenuState | null>(null);

  const updateAddMenu = useCallback((next: AddMenuState | null) => {
    addMenuRef.current = next;
    setAddMenu(next);
  }, []);

  const closeAddMenu = useCallback(() => {
    if (!addMenuRef.current) return;
    updateAddMenu(null);
  }, [updateAddMenu]);

  const setAddGroup = useCallback(
    (groupKey: string) => {
      const current = addMenuRef.current;
      if (!current || current.groupKey === groupKey) return;
      updateAddMenu({ ...current, groupKey });
    },
    [updateAddMenu],
  );

  const resetAddGroup = useCallback(() => {
    const current = addMenuRef.current;
    if (!current || !current.groupKey) return;
    updateAddMenu({ ...current, groupKey: null });
  }, [updateAddMenu]);

  /** 从右键菜单创建算子：放在源节点右侧并自动连线。 */
  const createFromAddMenu = useCallback(
    (menu: AddMenuState, kind: FlowNodeKind) => {
      const source = nodesRef.current.find((node) => node.id === menu.sourceId);
      const base = source?.position ?? { x: 80, y: 80 };
      // 在源节点附近找空位：优先右侧，其次上下错开，避免压住源节点或已有算子。
      const span = 112;
      const offsets: Array<[number, number]> = [
        [188, 0],
        [188, 140],
        [188, -140],
        [0, 150],
        [0, -150],
        [188, 280],
        [376, 0],
        [376, 140],
        [376, -140],
        [188, -280],
      ];
      const occupied = (pos: { x: number; y: number }) =>
        nodesRef.current.some(
          (node) =>
            Math.abs(node.position.x - pos.x) < span && Math.abs(node.position.y - pos.y) < span,
        );
      const spot =
        offsets
          .map(([dx, dy]) => ({ x: base.x + dx, y: base.y + dy }))
          .find((pos) => !occupied(pos)) ?? { x: base.x + 376, y: base.y + 280 };
      const node = createNode(kind, spot);
      addNode(node);
      connect({ source: menu.sourceId, target: node.id, sourceHandle: 'out', targetHandle: 'in-0' });
      updateAddMenu(null);
      message.success(`已添加 ${NODE_META[kind].label} 节点并自动连线`);
    },
    [addNode, connect, message, updateAddMenu],
  );

  const clearHelperLines = useCallback(() => {
    if (helperLinesRef.current.horizontal !== undefined || helperLinesRef.current.vertical !== undefined) {
      helperLinesRef.current = {};
      setHelperLines({});
    }
  }, []);

  // Ctrl（macOS 兼容 Cmd）按住时才启用对齐辅助线与吸附，拖动中途按下/松开即时生效
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const held = e.ctrlKey || e.metaKey;
      if (held === ctrlRef.current) return;
      ctrlRef.current = held;
      setCtrlActive(held);
      if (!held) {
        clearHelperLines();
        return;
      }
      const drag = dragChangeRef.current;
      if (!drag) return;
      const { horizontal, vertical } = getHelperLines(drag, nodesRef.current);
      helperLinesRef.current = { horizontal, vertical };
      setHelperLines({ horizontal, vertical });
    };
    const handleBlur = () => {
      ctrlRef.current = false;
      setCtrlActive(false);
      clearHelperLines();
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
      window.removeEventListener('blur', handleBlur);
    };
  }, [clearHelperLines]);

  useEffect(() => {
    if (!fitSignal) return;
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.22, duration: 220 });
    }, 240);
    return () => window.clearTimeout(timer);
  }, [fitSignal, fitView]);

  // 添加菜单：ESC、点击菜单外区域关闭；菜单内点击不穿透画布。
  useEffect(() => {
    if (!addMenu) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeAddMenu();
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.node-add-radial')) return;
      closeAddMenu();
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown, true);
    };
  }, [addMenu, closeAddMenu]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      const dragChange = changes.find(
        (c): c is Extract<NodeChange<FlowNode>, { type: 'position' }> => c.type === 'position' && Boolean((c as { dragging?: boolean }).dragging),
      );
      if (!dragChange || !ctrlRef.current) {
        dragChangeRef.current = dragChange ?? null;
        clearHelperLines();
        onNodesChange(changes);
        return;
      }
      dragChangeRef.current = dragChange;

      const { horizontal, vertical, snapPosition } = getHelperLines(dragChange, nodes);
      if (horizontal !== helperLinesRef.current.horizontal || vertical !== helperLinesRef.current.vertical) {
        helperLinesRef.current = { horizontal, vertical };
        setHelperLines({ horizontal, vertical });
      }

      if (snapPosition.x === undefined && snapPosition.y === undefined) {
        onNodesChange(changes);
        return;
      }
      const snapped = changes.map((change) => {
        if (change !== dragChange || !('position' in change) || !change.position) return change;
        return {
          ...change,
          position: {
            x: snapPosition.x ?? change.position.x,
            y: snapPosition.y ?? change.position.y,
          },
        };
      });
      onNodesChange(snapped as NodeChange<FlowNode>[]);
    },
    [nodes, onNodesChange, clearHelperLines],
  );

  const nodesWithWarnings = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        data: { ...n.data, warning: nodeWarning(n, nodes, edges) },
      })),
    [nodes, edges],
  );

  const selectedCount = nodes.filter((n) => n.selected).length;

  const displayEdges = useMemo(
    () =>
      edges.map((e) => ({
        ...e,
        type: 'smart',
        markerEnd: e.markerEnd || { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#94A3B8' },
      })),
    [edges],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      const check = validateConnection(conn.source, conn.target, conn.targetHandle, nodes, edges);
      if (!check.ok) {
        if (check.reason) message.error(check.reason);
        return;
      }
      connect(conn);
    },
    [nodes, edges, connect, message],
  );

  const isValidConnection = useCallback(
    (conn: Connection | FlowEdge) =>
      validateConnection(conn.source, conn.target, conn.targetHandle, nodes, edges).ok,
    [nodes, edges],
  );

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const kind = event.dataTransfer.getData('application/x-flow-node') as FlowNodeKind;
    const tablePayload = event.dataTransfer.getData('application/x-flow-table');
    const assetPayload = event.dataTransfer.getData('application/x-asset-table');
    if (!kind && !tablePayload && !assetPayload) return;
    if (kind) {
      const node = createNode(kind, { x: position.x - 60, y: position.y - 60 });
      addNode(node);
      message.success(`已添加 ${NODE_META[kind].label} 节点`);
      return;
    }
    if (assetPayload) {
      try {
        const payload = JSON.parse(assetPayload) as {
          assetTableId: string;
          displayName?: string;
          dataSourceId?: number;
          dataSourceName?: string;
          dbName?: string | null;
          tableName?: string;
        };
        const detail = await getAssetTable(payload.assetTableId);
        const fields = detail.fields.map((field) => {
          const comment = field.displayComment ?? field.comment ?? field.sourceComment;
          return {
            name: field.columnName,
            type: field.columnType,
            ...(field.sourceType ? { sourceType: field.sourceType } : {}),
            // 与数据源拖入保持一致：每个字段都写入 comment，无注释时回退 columnName。
            comment: comment || field.columnName,
          };
        });
        const node = createNode(
          'source',
          { x: position.x - 48, y: position.y - 48 },
          {
            dataSourceId: detail.dataSourceId || payload.dataSourceId || null,
            dataSourceName: detail.dataSourceName || payload.dataSourceName,
            dbName: detail.dbName ?? payload.dbName ?? undefined,
            tableName: detail.sourceTable || payload.tableName || '',
            fields,
          },
          detail.displayName || payload.displayName || detail.sourceTable,
        );
        addNode(node);
        message.success(
          `已添加 Source 节点：${detail.displayName || detail.sourceTable}（执行使用源表 ${detail.sourceTable}）`,
        );
      } catch (e) {
        message.error(`从数据资产创建 Source 节点失败：${(e as Error).message}`);
      }
      return;
    }
    if (tablePayload) {
      try {
        const payload = JSON.parse(tablePayload) as {
          dataSourceId: number;
          dataSourceName: string;
          dbName?: string;
          tableName: string;
        };
        const columns = await listColumns(payload.dataSourceId, payload.tableName);
        const node = createNode(
          'source',
          { x: position.x - 48, y: position.y - 48 },
          {
            dataSourceId: payload.dataSourceId,
            dataSourceName: payload.dataSourceName,
            dbName: payload.dbName,
            tableName: payload.tableName,
            fields: columns.map((c) => ({
              name: c.name,
              type: c.type,
              ...(c.sourceType ? { sourceType: c.sourceType } : {}),
              comment: c.comment || c.name,
            })),
          },
          payload.tableName,
        );
        addNode(node);
        message.success(`已添加 Source 节点：${payload.tableName}`);
      } catch (e) {
        message.error(`创建 Source 节点失败：${(e as Error).message}`);
      }
    }
  };

  const addAtCenter = (kind: FlowNodeKind) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    const center = screenToFlowPosition({
      x: (rect?.left || 0) + (rect?.width || 800) / 2,
      y: (rect?.top || 0) + (rect?.height || 600) / 2,
    });
    const node = createNode(kind, { x: center.x - 60, y: center.y - 60 });
    addNode(node);
    message.success(`已添加 ${NODE_META[kind].label} 节点`);
  };

  const requestExport = useCallback(
    async (nodeId: string) => {
      if (exportChecking) return;
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (!node || node.data.kind === 'sink') return;
      setExportChecking(true);
      message.loading({ content: '正在检查导出资格…', key: 'export-eligibility', duration: 0 });
      try {
        const result = await getExportEligibility(flowId, nodeId);
        if (!result.eligible) {
          message.warning({
            content: result.reason || '当前节点不可导出',
            key: 'export-eligibility',
            duration: 4,
          });
          return;
        }
        message.destroy('export-eligibility');
        setExportTarget({ nodeId, label: node.data.label });
        setExportEligibility(result);
        setExportFormat('parquet');
        setExportSeparator('');
        setExportOpen(true);
      } catch (e) {
        message.error({
          content: `导出资格检查失败：${(e as Error).message}`,
          key: 'export-eligibility',
          duration: 5,
        });
      } finally {
        setExportChecking(false);
      }
    },
    [exportChecking, flowId, message],
  );

  const submitExport = async () => {
    if (!exportTarget || exportSubmitting) return;
    setExportSubmitting(true);
    const formatLabel = EXPORT_FORMATS.find((f) => f.value === exportFormat)?.label || exportFormat;
    const separator = isCsvExportFormat(exportFormat) && exportSeparator !== '' ? exportSeparator : undefined;
    try {
      await createExportTask(flowId, exportTarget.nodeId, exportFormat, separator);
      setExportOpen(false);
      message.success('导出任务已提交');
      const separatorNote = separator ? `，分隔符 ${describeSeparator(separator)}` : '';
      notification.success({
        key: 'export-submitted',
        message: '导出任务已提交',
        description: `「${exportTarget.label}」将以 ${formatLabel} 格式导出${separatorNote}，完成后可在下载管理下载。`,
        duration: 8,
        actions: (
          <Button
            type="primary"
            size="small"
            icon={<CloudDownloadOutlined />}
            onClick={() => {
              notification.destroy('export-submitted');
              navigate('/downloads');
            }}
          >
            去下载管理
          </Button>
        ),
      });
    } catch (e) {
      message.error((e as Error).message || '导出任务提交失败');
    } finally {
      setExportSubmitting(false);
    }
  };

  const addGroup = addMenu?.groupKey
    ? NODE_GROUPS.find((group) => group.key === addMenu.groupKey) || null
    : null;
  const addGroupCategory = addGroup
    ? CATEGORY_META[addGroup.key as CategoryKey]
    : null;

  return (
    <div className="canvas-shell">
      <NodePalette onAdd={addAtCenter} />
      <div
        ref={wrapperRef}
        className="canvas-stage"
        onContextMenu={(event) => {
          // 右键单击节点立即打开添加菜单；画布空白保持浏览器默认行为。
          const target = event.target as HTMLElement | null;
          const nodeEl = target?.closest('.react-flow__node') as HTMLElement | null;
          if (!nodeEl) return;
          event.preventDefault();
          event.stopPropagation();
          const nodeId = nodeEl.getAttribute('data-id');
          if (!nodeId || !nodesRef.current.some((node) => node.id === nodeId)) return;
          const rect = wrapperRef.current?.getBoundingClientRect();
          // 菜单位置固定以节点 DOM 矩形中心为圆心，与鼠标在节点内的落点无关。
          const nodeRect = nodeEl.getBoundingClientRect();
          const centerX = nodeRect.left + nodeRect.width / 2 - (rect?.left || 0);
          const centerY = nodeRect.top + nodeRect.height / 2 - (rect?.top || 0);
          // 仅贴近画布边缘时整体平移，保证菜单完整可见；正常位置严格居中于节点。
          const maxX = Math.max(8, (rect?.width || 800) - RADIAL_SIZE - 8);
          const maxY = Math.max(8, (rect?.height || 600) - RADIAL_SIZE - 8);
          updateAddMenu({
            sourceId: nodeId,
            x: Math.min(Math.max(8, centerX - RADIAL_SIZE / 2), maxX),
            y: Math.min(Math.max(8, centerY - RADIAL_SIZE / 2), maxY),
            groupKey: null,
          });
        }}
        onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <ExportActionProvider value={{ onExport: requestExport }}>
      <ReactFlow
        nodes={nodesWithWarnings}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onConnectEnd={(_event, state) => {
          const anyState = state as unknown as {
            isValid?: boolean;
            fromNode?: { id: string } | null;
            toNode?: { id: string } | null;
            toHandle?: { id: string | null } | null;
          };
          if (anyState.isValid) return;
          if (!anyState.fromNode || !anyState.toNode) return;
          const check = validateConnection(
            anyState.fromNode.id,
            anyState.toNode.id,
            anyState.toHandle?.id,
            nodes,
            edges,
          );
          if (!check.ok && check.reason) message.error(check.reason);
        }}
        onNodeClick={(_e, node) => {
          closeAddMenu();
          requestSelect(node.id);
        }}
        onNodeDoubleClick={(event, node) => {
          // Handle、执行角标、导出按钮、行数标签上的双击不触发预览。
          const target = event.target as HTMLElement | null;
          if (target?.closest(PREVIEW_IGNORE_SELECTOR)) return;
          closeAddMenu();
          requestSelect(node.id);
          const kind = node.data.kind;
          if (kind === 'sink') {
            message.info('Sink 节点无数据预览');
            return;
          }
          if (kind === 'llm') {
            // 大模型预览会真实调用模型，先确认再发起。
            modal.confirm({
              title: '预览大模型节点数据？',
              content: `「${node.data.label}」的预览会真实调用模型，可能产生费用，是否继续？`,
              okText: '继续预览',
              cancelText: '取消',
              onOk: () => requestPreview(node.id),
            });
            return;
          }
          requestPreview(node.id);
        }}
        onPaneClick={() => {
          closeAddMenu();
          requestSelect(null);
        }}
        onMoveStart={() => {
          closeAddMenu();
        }}
        onMoveEnd={(_e, vp) => setViewport(vp)}
        defaultViewport={viewport}
        fitView
        fitViewOptions={{ padding: 0.22 }}
        minZoom={0.3}
        maxZoom={2}
        deleteKeyCode={['Backspace', 'Delete']}
        selectionOnDrag
        multiSelectionKeyCode="Shift"
        panOnScroll
        defaultEdgeOptions={{
          type: 'smart',
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#94A3B8' },
        }}
        proOptions={{ hideAttribution: true }}
        style={{ background: 'transparent' }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} color="var(--dot-color)" />
        <HelperLinesRenderer horizontal={helperLines.horizontal} vertical={helperLines.vertical} />
        <Controls position="bottom-left" showInteractive={false} />
        {nodes.length ? (
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            nodeStrokeWidth={2}
            nodeColor={(n) => nodeAccent((n.data as { kind: FlowNodeKind }).kind) || '#94A3B8'}
            maskColor="rgba(15, 18, 32, 0.55)"
            style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 10, width: 168, height: 112 }}
          />
        ) : null}
      </ReactFlow>
      </ExportActionProvider>

      {addMenu ? (
        <div
          className="node-add-radial"
          style={{ left: addMenu.x, top: addMenu.y, width: RADIAL_SIZE, height: RADIAL_SIZE }}
          role="menu"
          aria-label="添加算子"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {addGroup ? (
            <>
              <svg
                className="node-add-radial-ring"
                width={RADIAL_SIZE}
                height={RADIAL_SIZE}
                viewBox={`0 0 ${RADIAL_SIZE} ${RADIAL_SIZE}`}
                aria-hidden="true"
              >
                <circle
                  className="radial-expand-band"
                  cx={RADIAL_CENTER}
                  cy={RADIAL_CENTER}
                  r={RADIAL_RING_R}
                />
                <circle
                  className="radial-expand-outline"
                  cx={RADIAL_CENTER}
                  cy={RADIAL_CENTER}
                  r={RADIAL_RING_R}
                />
              </svg>
              {addGroup.kinds.map((kind, index) => {
                const angle = -90 + (360 / addGroup.kinds.length) * index;
                const point = polarPoint(RADIAL_RING_R, angle);
                return (
                  <button
                    key={kind}
                    type="button"
                    className={`radial-op node-cat--${addGroup.key}`}
                    style={{
                      left: point.x - RADIAL_OP_D / 2,
                      top: point.y - RADIAL_OP_D / 2,
                    }}
                    title={NODE_META[kind].desc}
                    onClick={() => createFromAddMenu(addMenu, kind)}
                  >
                    <span className="radial-op-icon">{NODE_META[kind].icon}</span>
                    <span className="radial-op-label">{NODE_META[kind].label}</span>
                  </button>
                );
              })}
            </>
          ) : (
            RADIAL_CATEGORIES.map(({ key, center }) => {
              const group = NODE_GROUPS.find((item) => item.key === key);
              const category = CATEGORY_META[key];
              if (!group) return null;
              const point = polarPoint(RADIAL_RING_R, center);
              return (
                <button
                  key={key}
                  type="button"
                  className={`radial-category node-cat--${key}`}
                  style={{
                    left: point.x - RADIAL_CATEGORY_D / 2,
                    top: point.y - RADIAL_CATEGORY_D / 2,
                  }}
                  onClick={() => setAddGroup(key)}
                  aria-label={`打开${group.label}`}
                >
                  <span className="radial-category-icon">{category.icon}</span>
                  <span className="radial-category-label">{group.label}</span>
                </button>
              );
            })
          )}

          {addGroup && addGroupCategory ? (
            <div
              className={`radial-hub radial-hub--category node-cat--${addGroup.key}`}
              style={{
                left: RADIAL_CENTER - RADIAL_HUB_SIZE / 2,
                top: RADIAL_CENTER - RADIAL_HUB_SIZE / 2,
                width: RADIAL_HUB_SIZE,
                height: RADIAL_HUB_SIZE,
              }}
            >
              <span className="radial-hub-icon" aria-hidden="true">
                {addGroupCategory.icon}
              </span>
              <span className="radial-hub-name">{addGroup.label}</span>
              <button
                type="button"
                className="radial-back-glass"
                style={{ width: RADIAL_BACK_SIZE, height: RADIAL_BACK_SIZE }}
                onClick={resetAddGroup}
                aria-label="返回"
              >
                <span className="radial-back-arrow" aria-hidden="true">
                  ←
                </span>
                <span className="radial-back-text">返回</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {dragOver ? (
        <div
          style={{
            position: 'absolute',
            inset: 10,
            border: '2px dashed var(--color-primary)',
            borderRadius: 14,
            pointerEvents: 'none',
            background: 'rgba(79,107,255,.04)',
            zIndex: 11,
          }}
        />
      ) : null}

      {nodes.length === 0 ? (
        <div className="canvas-empty">
          <div className="canvas-empty-card">
            <h3>从左侧拖入数据资产或数据源表开始编排</h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: 0 }}>
              画布改动自动保存；节点配置修改后需在面板内手动保存。
            </p>
            <ol className="steps">
              <li>
                <span className="step-num">1</span>
                <span>在左侧切换「数据资产」或「数据源」，找到要处理的表。</span>
              </li>
              <li>
                <span className="step-num">2</span>
                <span>把表拖到画布，生成圆形 Source 节点；资产表使用展示名，执行仍用源表名。</span>
              </li>
              <li>
                <span className="step-num">3</span>
                <span>从节点库拖入加工节点并连线，非法连线会被即时拦截。</span>
              </li>
            </ol>
            <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-tertiary)' }}>
              <ThunderboltFilled style={{ color: 'var(--color-primary)' }} />
              节点 ID 与首节点位置会写入 dag_json，后端 DAG 解析直接消费。
            </div>
          </div>
        </div>
      ) : null}

      {selectedCount > 1 ? (
        <div
          style={{
            position: 'absolute',
            top: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 14,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border)',
            borderRadius: 999,
            boxShadow: 'var(--shadow-card)',
            padding: '6px 8px 6px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 12,
          }}
        >
          <span>
            已选中 <b>{selectedCount}</b> 个节点
          </span>
          <button
            className="chip chip--danger"
            style={{ border: 0, cursor: 'pointer' }}
            onClick={() => {
              const ids = nodes.filter((n) => n.selected).map((n) => n.id);
              removeNodes(ids);
              message.success(`已删除 ${ids.length} 个节点`);
            }}
          >
            <DeleteOutlined /> 删除
          </button>
        </div>
      ) : null}

      <div
        style={{
          position: 'absolute',
          bottom: 14,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 9,
          fontSize: 11,
          color: 'var(--text-tertiary)',
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border)',
          borderRadius: 999,
          padding: '4px 12px',
          opacity: 0.9,
        }}
      >
        拖拽移动 · <span style={{ color: ctrlActive ? 'var(--color-primary)' : 'inherit', fontWeight: ctrlActive ? 600 : 400 }}>
          {ctrlActive ? 'Ctrl 吸附对齐已开启' : '按住 Ctrl 拖动节点可吸附对齐'}
        </span> · 滚轮缩放 · 框选多选 · Delete 删除 · {flowId ? `flow_${flowId}` : ''}
      </div>

      <Modal
        open={exportOpen}
        title={`导出节点数据 · ${exportTarget?.label || ''}`}
        width={520}
        onCancel={() => {
          if (!exportSubmitting) setExportOpen(false);
        }}
        maskClosable={false}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button disabled={exportSubmitting} onClick={() => setExportOpen(false)}>
              取消
            </Button>
            <Button type="primary" loading={exportSubmitting} onClick={() => void submitExport()}>
              提交导出
            </Button>
          </div>
        }
      >
        <div className="export-modal">
          <div className="export-modal-meta">
            <div>
              <span>目标表</span>
              <b className="mono" title={exportEligibility?.targetTable || undefined}>
                {exportEligibility?.targetTable || '—'}
              </b>
            </div>
            <div>
              <span>最近执行</span>
              <b>{exportEligibility?.lastRunStatus || '—'}</b>
            </div>
          </div>
          <div className="export-modal-label">导出格式</div>
          <Radio.Group
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
            className="export-format-group"
          >
            {EXPORT_FORMATS.map((f) => (
              <Radio key={f.value} value={f.value} className="export-format-item">
                <span className="export-format-label">{f.label}</span>
                <span className="export-format-desc">{f.desc}</span>
              </Radio>
            ))}
          </Radio.Group>
          {isCsvExportFormat(exportFormat) ? (
            <div className="export-separator">
              <div className="export-modal-label">
                分隔符<span className="export-separator-optional">（可选）</span>
              </div>
              <Input
                value={exportSeparator}
                onChange={(e) => setExportSeparator(e.target.value)}
                placeholder="不填写默认逗号（,）"
                allowClear
                maxLength={8}
              />
              <div className="export-separator-quick">
                <span className="soft-label">快捷选择</span>
                {SEPARATOR_SHORTCUTS.map((item) => (
                  <Button
                    key={item.label}
                    size="small"
                    type={exportSeparator === item.value ? 'primary' : 'default'}
                    onClick={() => setExportSeparator(item.value)}
                  >
                    {item.label}
                    <span className="export-separator-code">{item.value}</span>
                  </Button>
                ))}
              </div>
              <div className="form-hint">
                不填写时默认使用英文逗号（,）分隔；制表符快捷项按后端约定以 \t 提交。
              </div>
            </div>
          ) : null}
          <div className="form-hint">
            大数据量优先选择 parquet / orc，文件更小、下载更快；仅支持 Doris 整表导出。
          </div>
        </div>
      </Modal>
      </div>
    </div>
  );
}

export default function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
