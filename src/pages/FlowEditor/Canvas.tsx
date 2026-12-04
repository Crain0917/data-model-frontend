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
  CopyOutlined,
  DeleteOutlined,
  ThunderboltFilled,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { FlowEdge, FlowNode, FlowNodeKind } from '../../types';
import { NODE_GROUPS, NODE_META } from '../../utils/nodeMeta';
import { createNode, newNodeId } from '../../utils/dagUtils';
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

const RING_LONG_PRESS_MS = 300;
const RING_MOVE_TOLERANCE = 5;
const RING_RADIUS = 98;
const RING_OUTER_RADIUS = 192;
const RING_GROUP_ANGLES = [-90, 0, 90, 180];

interface RingMenuState {
  sourceId: string;
  x: number;
  y: number;
  groupKey: string | null;
  hoveredKind: FlowNodeKind | null;
}

interface NodeContextMenuState {
  nodeId: string;
  x: number;
  y: number;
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

const CONTEXT_GUARD_AFTER_GESTURE_MS = 350;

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
  const [ringMenu, setRingMenu] = useState<RingMenuState | null>(null);
  const ringMenuRef = useRef<RingMenuState | null>(null);
  const [nodeMenu, setNodeMenu] = useState<NodeContextMenuState | null>(null);
  const nodeMenuRef = useRef<NodeContextMenuState | null>(null);
  const longPressRef = useRef<{ nodeId: string; startX: number; startY: number; timer: number } | null>(null);
  // 右键手势窗口内屏蔽浏览器原生右键菜单；手势结束约 350ms 后恢复。
  const contextGuardRef = useRef(false);
  const contextGuardTimerRef = useRef<number | null>(null);

  const armContextGuard = useCallback(() => {
    contextGuardRef.current = true;
    if (contextGuardTimerRef.current !== null) {
      window.clearTimeout(contextGuardTimerRef.current);
      contextGuardTimerRef.current = null;
    }
  }, []);

  const releaseContextGuardSoon = useCallback(() => {
    if (contextGuardTimerRef.current !== null) window.clearTimeout(contextGuardTimerRef.current);
    contextGuardTimerRef.current = window.setTimeout(() => {
      contextGuardRef.current = false;
      contextGuardTimerRef.current = null;
    }, CONTEXT_GUARD_AFTER_GESTURE_MS);
  }, []);

  useEffect(() => {
    const onContextMenuCapture = (event: MouseEvent) => {
      if (!contextGuardRef.current) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('contextmenu', onContextMenuCapture, true);
    return () => {
      window.removeEventListener('contextmenu', onContextMenuCapture, true);
      if (contextGuardTimerRef.current !== null) window.clearTimeout(contextGuardTimerRef.current);
      contextGuardTimerRef.current = null;
      contextGuardRef.current = false;
    };
  }, []);

  const updateRingMenu = useCallback((next: RingMenuState | null) => {
    ringMenuRef.current = next;
    setRingMenu(next);
  }, []);

  const updateNodeMenu = useCallback((next: NodeContextMenuState | null) => {
    nodeMenuRef.current = next;
    setNodeMenu(next);
  }, []);

  const closeRingMenu = useCallback(() => {
    if (!ringMenuRef.current) return;
    updateRingMenu(null);
  }, [updateRingMenu]);

  const closeNodeMenu = useCallback(() => {
    if (!nodeMenuRef.current) return;
    updateNodeMenu(null);
  }, [updateNodeMenu]);

  const setRingGroup = useCallback(
    (groupKey: string | null, hoveredKind: FlowNodeKind | null = null) => {
      const current = ringMenuRef.current;
      if (!current) return;
      if (current.groupKey === groupKey && current.hoveredKind === hoveredKind) return;
      updateRingMenu({ ...current, groupKey, hoveredKind });
    },
    [updateRingMenu],
  );

  const createFromRing = useCallback(
    (menu: RingMenuState, kind: FlowNodeKind, clientX: number, clientY: number) => {
      const point = screenToFlowPosition({ x: clientX, y: clientY });
      const node = createNode(kind, { x: point.x - 60, y: point.y - 60 });
      addNode(node);
      connect({ source: menu.sourceId, target: node.id, sourceHandle: 'out', targetHandle: 'in-0' });
      message.success(`已添加 ${NODE_META[kind].label} 节点并自动连线`);
    },
    [screenToFlowPosition, addNode, connect, message],
  );

  const handleStageMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 2) return;
    const target = event.target as HTMLElement | null;
    const nodeEl = target?.closest('.react-flow__node') as HTMLElement | null;
    const nodeId = nodeEl?.getAttribute('data-id');
    if (!nodeId) return;
    armContextGuard();
    closeNodeMenu();
    const rect = wrapperRef.current?.getBoundingClientRect();
    const x = event.clientX - (rect?.left || 0);
    const y = event.clientY - (rect?.top || 0);
    const timer = window.setTimeout(() => {
      longPressRef.current = null;
      closeNodeMenu();
      updateRingMenu({ sourceId: nodeId, x, y, groupKey: null, hoveredKind: null });
    }, RING_LONG_PRESS_MS);
    longPressRef.current = {
      nodeId,
      startX: event.clientX,
      startY: event.clientY,
      timer,
    };
  };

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

  // 右键长按计时：移动超过阈值取消；菜单打开后由鼠标释放位置决定算子。
  useEffect(() => {
    const onMouseMove = (event: MouseEvent) => {
      const press = longPressRef.current;
      if (!press || ringMenuRef.current) return;
      if (
        Math.hypot(event.clientX - press.startX, event.clientY - press.startY) >
        RING_MOVE_TOLERANCE
      ) {
        window.clearTimeout(press.timer);
        longPressRef.current = null;
      }
    };
    const onMouseUp = (event: MouseEvent) => {
      if (event.button === 2) releaseContextGuardSoon();
      const press = longPressRef.current;
      if (press) {
        window.clearTimeout(press.timer);
        longPressRef.current = null;
      }
      const menu = ringMenuRef.current;
      if (menu) {
        const el = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
        const opEl = el?.closest('[data-ring-kind]') as HTMLElement | null;
        const kind = opEl?.getAttribute('data-ring-kind') as FlowNodeKind | null;
        updateRingMenu(null);
        if (kind) createFromRing(menu, kind, event.clientX, event.clientY);
        return;
      }
      // 短按右键（未达长按时长、位移小于阈值）：在鼠标位置打开节点菜单。
      if (press && !nodeMenuRef.current) {
        if (!nodesRef.current.some((node) => node.id === press.nodeId)) return;
        const rect = wrapperRef.current?.getBoundingClientRect();
        const x = event.clientX - (rect?.left || 0);
        const y = event.clientY - (rect?.top || 0);
        const maxX = Math.max(8, (rect?.width || 800) - 176);
        const maxY = Math.max(8, (rect?.height || 600) - 96);
        updateNodeMenu({
          nodeId: press.nodeId,
          x: Math.min(Math.max(8, x), maxX),
          y: Math.min(Math.max(8, y), maxY),
        });
      }
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [createFromRing, updateRingMenu, updateNodeMenu, releaseContextGuardSoon]);

  useEffect(() => {
    if (!ringMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRingMenu();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ringMenu, closeRingMenu]);

  // 右键菜单：ESC、点击菜单外区域关闭；菜单内点击不触发画布逻辑。
  useEffect(() => {
    if (!nodeMenu) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeNodeMenu();
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.node-context-menu')) return;
      closeNodeMenu();
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown, true);
    };
  }, [nodeMenu, closeNodeMenu]);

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

  const copyNode = (nodeId: string) => {
    const source = nodesRef.current.find((node) => node.id === nodeId);
    closeNodeMenu();
    if (!source) return;
    const kind = source.data.kind;
    const config = JSON.parse(JSON.stringify(source.data.config ?? {})) as FlowNode['data']['config'];
    const clone = {
      id: newNodeId(kind),
      type: source.type || kind,
      position: { x: source.position.x + 36, y: source.position.y + 36 },
      data: {
        label: source.data.label,
        kind,
        color: source.data.color,
        config,
      },
    } as FlowNode;
    addNode(clone);
    message.success(`已复制节点「${source.data.label}」`);
  };

  const deleteNode = (nodeId: string) => {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    closeNodeMenu();
    if (!node) return;
    modal.confirm({
      title: `删除节点「${node.data.label}」？`,
      content: '其配置与相连的线将一并删除。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        removeNodes([nodeId]);
        message.success('节点已删除');
      },
    });
  };

  const ringGroup = ringMenu?.groupKey
    ? NODE_GROUPS.find((group) => group.key === ringMenu.groupKey) || null
    : null;
  const ringGroupIndex = ringGroup ? NODE_GROUPS.findIndex((group) => group.key === ringGroup.key) : -1;

  return (
    <div className="canvas-shell">
      <NodePalette onAdd={addAtCenter} />
      <div
        ref={wrapperRef}
        className="canvas-stage"
        onMouseDown={handleStageMouseDown}
        onContextMenu={(event) => {
          // 只拦截节点上的原生菜单；画布空白与其他区域保持浏览器默认行为。
          const target = event.target as HTMLElement | null;
          if (!target?.closest('.react-flow__node')) return;
          event.preventDefault();
          event.stopPropagation();
          if (ringMenuRef.current) closeRingMenu();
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
          closeNodeMenu();
          requestSelect(node.id);
        }}
        onPaneClick={() => {
          closeRingMenu();
          closeNodeMenu();
          requestSelect(null);
        }}
        onMoveStart={() => {
          closeRingMenu();
          closeNodeMenu();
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
            nodeColor={(n) => NODE_META[(n.data as { kind: FlowNodeKind }).kind]?.tint || '#94A3B8'}
            maskColor="rgba(15, 18, 32, 0.55)"
            style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 10, width: 168, height: 112 }}
          />
        ) : null}
      </ReactFlow>
      </ExportActionProvider>

      {ringMenu ? (
        <div
          className="radial-menu"
          style={{ left: ringMenu.x, top: ringMenu.y }}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <div className="radial-menu-dot" />
          {NODE_GROUPS.map((group, index) => {
            const angle = RING_GROUP_ANGLES[index] ?? index * 90 - 90;
            const rad = (angle * Math.PI) / 180;
            const active = ringMenu.groupKey === group.key;
            return (
              <button
                key={group.key}
                type="button"
                className={`radial-category${active ? ' is-active' : ''}`}
                style={{
                  transform: `translate(-50%, -50%) translate(${Math.cos(rad) * RING_RADIUS}px, ${
                    Math.sin(rad) * RING_RADIUS
                  }px)`,
                }}
                onMouseEnter={() => setRingGroup(group.key)}
              >
                {group.label}
              </button>
            );
          })}
          {ringGroup && ringGroupIndex >= 0
            ? (() => {
                const base = RING_GROUP_ANGLES[ringGroupIndex] ?? 0;
                const count = ringGroup.kinds.length;
                const step = count <= 1 ? 0 : Math.min(30, 190 / (count - 1));
                const start = base - (step * (count - 1)) / 2;
                return ringGroup.kinds.map((kind, index) => {
                  const angle = start + step * index;
                  const rad = (angle * Math.PI) / 180;
                  const hovered = ringMenu.hoveredKind === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      data-ring-kind={kind}
                      className={`radial-op${hovered ? ' is-hover' : ''}`}
                      style={{
                        transform: `translate(-50%, -50%) translate(${
                          Math.cos(rad) * RING_OUTER_RADIUS
                        }px, ${Math.sin(rad) * RING_OUTER_RADIUS}px)`,
                        ['--radial-accent' as string]: NODE_META[kind].tint,
                      }}
                      onMouseEnter={() => setRingGroup(ringGroup.key, kind)}
                    >
                      <span className="radial-op-icon">{NODE_META[kind].icon}</span>
                      <span className="radial-op-label">{NODE_META[kind].label}</span>
                    </button>
                  );
                });
              })()
            : null}
        </div>
      ) : null}

      {nodeMenu ? (
        <div
          className="node-context-menu"
          style={{ left: nodeMenu.x, top: nodeMenu.y }}
          role="menu"
          onMouseDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <button
            type="button"
            className="node-context-item"
            role="menuitem"
            onClick={() => copyNode(nodeMenu.nodeId)}
          >
            <CopyOutlined />
            <span>复制节点</span>
          </button>
          <div className="node-context-divider" />
          <button
            type="button"
            className="node-context-item is-danger"
            role="menuitem"
            onClick={() => deleteNode(nodeMenu.nodeId)}
          >
            <DeleteOutlined />
            <span>删除节点</span>
          </button>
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
