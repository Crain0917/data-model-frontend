import { create } from 'zustand';
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react';
import type { AnyNodeConfig, FlowDetail, FlowEdge, FlowNode, FlowViewport } from '../../types';
import { getFlow, saveDag } from '../../api/flow';
import { descendantsOf } from '../../utils/dagUtils';
import { displayLabel, toDagJson } from '../../utils/dagJson';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

export interface NodeDraft {
  config: AnyNodeConfig;
  label: string;
  color: string;
}

/** 面板首次归一化写入的基线；与草稿全等时不算修改。 */
export type NodeBaseline = NodeDraft;

export function savedDraftOf(node: FlowNode): NodeDraft {
  return { config: node.data.config, label: node.data.label, color: node.data.color };
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => deepEqual(left[key], right[key]));
}

/** 草稿与基线（缺省为节点已保存值）逐字段深比较，只有真实差异才算脏。 */
export function draftDirty(
  node: FlowNode | undefined,
  draft: NodeDraft | undefined,
  baseline: NodeBaseline | undefined,
): boolean {
  if (!draft) return false;
  const base = baseline || (node ? savedDraftOf(node) : undefined);
  return !base || !deepEqual(draft, base);
}

export function dirtyDraftIds(
  nodes: FlowNode[],
  drafts: Record<string, NodeDraft>,
  baselines: Record<string, NodeBaseline>,
): string[] {
  return Object.keys(drafts).filter((id) =>
    draftDirty(
      nodes.find((n) => n.id === id),
      drafts[id],
      baselines[id],
    ),
  );
}

function persistNodes(nodes: FlowNode[]): FlowNode[] {
  return nodes.map(({ selected, data, ...rest }) => {
    const { runStatus, runRows, runProgress, ...persistedData } = data;
    return { ...rest, selected: false, data: persistedData };
  }) as FlowNode[];
}

/** 把面板静默归一化（silentDrafts）后的配置并入节点，供保存与 toDagJson 使用；用户未保存的脏草稿不并入。 */
function withSilentDrafts(
  nodes: FlowNode[],
  drafts: Record<string, NodeDraft>,
  silentDrafts: Record<string, true>,
): FlowNode[] {
  return nodes.map((node) => {
    if (!silentDrafts[node.id]) return node;
    const draft = drafts[node.id];
    if (!draft) return node;
    return {
      ...node,
      data: { ...node.data, config: draft.config, label: draft.label, color: draft.color },
    };
  });
}

const RUN_STATUS_KEY_PREFIX = 'df.editor.nodeStatus.';
const TERMINAL_STATUS = new Set<NonNullable<FlowNode['data']['runStatus']>>([
  'SUCCESS',
  'FAILED',
  'SKIPPED',
]);

interface CachedRunState {
  status: NonNullable<FlowNode['data']['runStatus']>;
  rows: number | null;
}

/**
 * 按 flowId 缓存节点终态与成功行数；RUNNING 不落盘，避免重启后显示卡在运行中。
 * 兼容旧格式：旧值是纯状态字符串（如 "SUCCESS"），行数视为 null。
 */
function readRunStateCache(flowId: string): Record<string, CachedRunState> {
  try {
    const raw = localStorage.getItem(`${RUN_STATUS_KEY_PREFIX}${flowId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const result: Record<string, CachedRunState> = {};
    Object.entries(parsed || {}).forEach(([id, value]) => {
      if (value && typeof value === 'object') {
        const entry = value as Record<string, unknown>;
        const status = String(entry.status || '').toUpperCase() as NonNullable<
          FlowNode['data']['runStatus']
        >;
        if (!TERMINAL_STATUS.has(status)) return;
        result[id] = {
          status,
          rows: typeof entry.rows === 'number' && Number.isFinite(entry.rows) ? entry.rows : null,
        };
        return;
      }
      const status = String(value || '').toUpperCase() as NonNullable<FlowNode['data']['runStatus']>;
      if (TERMINAL_STATUS.has(status)) result[id] = { status, rows: null };
    });
    return result;
  } catch {
    return {};
  }
}

function writeRunStateCache(flowId: string, cache: Record<string, CachedRunState>) {
  try {
    localStorage.setItem(`${RUN_STATUS_KEY_PREFIX}${flowId}`, JSON.stringify(cache));
  } catch {
    // 本地存储不可用时忽略，服务端 /runs 仍可恢复
  }
}

export interface DraftPrompt {
  /** 选择的目标节点；null = 关闭抽屉。 */
  nextId: string | null;
  /** select：切换/关闭节点；action：运行等操作前处理草稿。 */
  mode: 'select' | 'action';
}

let draftActionResolve: ((ok: boolean) => void) | null = null;

interface FlowState {
  flow: FlowDetail | null;
  nodes: FlowNode[];
  edges: FlowEdge[];
  selectedNodeId: string | null;
  loading: boolean;
  error: string | null;
  saveStatus: SaveStatus;
  saveError: string | null;
  lastSavedAt: string | null;
  changeSeq: number;
  viewport: FlowViewport;
  /** 节点配置草稿：只在前端内存，画布保存不会写入。 */
  drafts: Record<string, NodeDraft>;
  /** 首次归一化形成的比较基线；草稿与基线全等即视为未修改。 */
  baselines: Record<string, NodeBaseline>;
  /** 仅由面板静默归一化产生、未被用户编辑的草稿；关闭面板时不能丢弃。 */
  silentDrafts: Record<string, true>;
  pendingDraft: DraftPrompt | null;
  /** 顶部导航离开编辑器时待确认的目标路径。 */
  pendingLeavePath: string | null;
  /** 画布双击节点发起的预览请求；由 ConfigDrawer 在节点选中后消费。 */
  previewRequest: { nodeId: string; nonce: number } | null;
  load: (id: string) => Promise<void>;
  setNodes: (nodes: FlowNode[]) => void;
  onNodesChange: (changes: NodeChange<FlowNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<FlowEdge>[]) => void;
  connect: (conn: Connection) => void;
  addNode: (node: FlowNode) => void;
  removeNodes: (ids: string[]) => void;
  updateNodeConfig: (id: string, config: AnyNodeConfig) => void;
  updateNodeConfigSilent: (id: string, config: AnyNodeConfig) => void;
  updateNodeData: (id: string, patch: Partial<FlowNode['data']>) => void;
  discardDraft: (id: string) => void;
  /** 返回 null 表示保存成功；否则返回后端中文原因（草稿已回滚保留）。 */
  saveNodeDraft: (id: string) => Promise<string | null>;
  requestSelect: (nextId: string | null) => void;
  /** 双击节点：请求选中后直接打开该节点数据预览。 */
  requestPreview: (nodeId: string) => void;
  consumePreviewRequest: () => void;
  resolveDraftPrompt: (action: 'save' | 'discard' | 'cancel') => Promise<string | null>;
  whenDraftsResolved: () => Promise<boolean>;
  /** 路由离开前请求确认；无脏草稿时返回 true 表示可直接跳转。 */
  requestLeave: (path: string) => boolean;
  resolveLeave: (action: 'save' | 'discard' | 'cancel') => Promise<{ go: boolean; error?: string }>;
  /**
   * rows 省略时：SUCCESS 保留原行数，其余状态清空行数。
   * progress 仅在 RUNNING 时生效，其余状态一律清空 runProgress。
   */
  setRunStatus: (
    id: string,
    status: FlowNode['data']['runStatus'],
    rows?: number | null,
    progress?: { loaded: number; total: number | null } | null,
  ) => void;
  setSelected: (id: string | null) => void;
  setViewport: (viewport: FlowViewport) => void;
  swapJoinInputs: (nodeId: string) => void;
  setFlowMeta: (patch: Partial<FlowDetail>) => void;
  save: (force?: boolean) => Promise<void>;
}

function nowTime() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

let edgeSeq = 0;
let previewSeq = 0;

export const useFlowStore = create<FlowState>((set, get) => {
  /** 清除指定节点集合的运行状态与本地缓存；没有变化时不触发渲染。 */
  const clearRunStatesByIds = (ids: Iterable<string>) => {
    const idSet = new Set(ids);
    if (!idSet.size) return;
    const { nodes, flow } = get();
    let nodesTouched = false;
    const nextNodes = nodes.map((node) => {
      if (!idSet.has(node.id)) return node;
      if (node.data.runStatus == null && node.data.runRows == null && !node.data.runProgress)
        return node;
      nodesTouched = true;
      return { ...node, data: { ...node.data, runStatus: null, runRows: null, runProgress: null } };
    });
    const flowId = flow?.id;
    const cache = flowId ? readRunStateCache(flowId) : {};
    let cacheTouched = false;
    idSet.forEach((id) => {
      if (cache[id]) {
        delete cache[id];
        cacheTouched = true;
      }
    });
    if (nodesTouched) set({ nodes: nextNodes });
    if (flowId && cacheTouched) writeRunStateCache(flowId, cache);
  };

  /** 清除根节点及其全部下游后代的运行状态（配置或连线变化后避免误判“已执行”）。 */
  const clearRunStatesWithDescendants = (rootIds: string[]) => {
    if (!rootIds.length) return;
    const ids = descendantsOf(rootIds, get().edges);
    rootIds.forEach((id) => ids.add(id));
    clearRunStatesByIds(ids);
  };

  return {
  flow: null,
  nodes: [],
  edges: [],
  selectedNodeId: null,
  loading: true,
  error: null,
  saveStatus: 'saved',
  saveError: null,
  lastSavedAt: null,
  changeSeq: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
  drafts: {},
  baselines: {},
  silentDrafts: {},
  pendingDraft: null,
  pendingLeavePath: null,
  previewRequest: null,

  load: async (id) => {
    draftActionResolve = null;
    set({
      loading: true,
      error: null,
      selectedNodeId: null,
      changeSeq: 0,
      drafts: {},
      baselines: {},
      silentDrafts: {},
      pendingDraft: null,
      pendingLeavePath: null,
      previewRequest: null,
    });
    try {
      const flow = await getFlow(id);
      const cachedRun = readRunStateCache(flow.id);
      set({
        flow,
        nodes: (flow.nodes || []).map((n) => ({
          ...n,
          selected: false,
          data: {
            ...n.data,
            label: displayLabel(n.data.kind, n.data.label),
            runStatus: cachedRun[n.id]?.status || null,
            runRows: cachedRun[n.id]?.rows ?? null,
            runProgress: null,
          },
        })),
        edges: flow.edges || [],
        viewport: flow.viewport || { x: 0, y: 0, zoom: 1 },
        loading: false,
        saveStatus: 'saved',
        saveError: null,
        lastSavedAt: flow.updateTime?.slice(11, 19) || null,
      });
    } catch (e) {
      set({ loading: false, error: (e as Error).message || '任务加载失败' });
    }
  },

  setNodes: (nodes) => set({ nodes }),

  onNodesChange: (changes) => {
    const prev = get();
    const nodes = applyNodeChanges(changes, prev.nodes) as FlowNode[];
    const removed = changes.filter((c) => c.type === 'remove').map((c) => (c as { id: string }).id);
    // 删除前先按原有连线找出受影响的下游，删除后其输入已改变，不能沿用旧结果。
    const affected = removed.length ? descendantsOf(removed, prev.edges) : null;
    removed.forEach((id) => affected?.add(id));
    let edges = prev.edges;
    if (removed.length) {
      const ids = new Set(nodes.map((n) => n.id));
      edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    }
    const structural = changes.some(
      (c) => c.type !== 'select' && c.type !== 'dimensions',
    );
    set({
      nodes,
      edges,
      changeSeq: structural ? prev.changeSeq + 1 : prev.changeSeq,
      saveStatus: structural ? 'dirty' : prev.saveStatus,
    });
    if (affected) clearRunStatesByIds(affected);
  },

  onEdgesChange: (changes) => {
    const prev = get();
    const edges = applyEdgeChanges(changes, prev.edges) as FlowEdge[];
    const structural = changes.some((c) => c.type !== 'select');
    set({
      edges,
      changeSeq: structural ? prev.changeSeq + 1 : prev.changeSeq,
      saveStatus: structural ? 'dirty' : prev.saveStatus,
    });
    if (!structural) return;
    // 连线增删会改变节点输入，受影响的目标节点及其下游不能再沿用旧执行结果。
    const affected: string[] = [];
    changes.forEach((c) => {
      if (c.type === 'remove') {
        const old = prev.edges.find((e) => e.id === c.id);
        if (old) affected.push(old.target);
      } else if (c.type === 'add') {
        const item = (c as { item?: FlowEdge }).item;
        if (item?.target) affected.push(item.target);
      } else if (c.type === 'replace') {
        const item = (c as { item?: FlowEdge }).item;
        if (item?.target) affected.push(item.target);
        const old = prev.edges.find((e) => e.id === (c as { id?: string }).id);
        if (old?.target) affected.push(old.target);
      }
    });
    clearRunStatesWithDescendants(affected);
  },

  connect: (conn) => {
    if (!conn.source || !conn.target) return;
    const prev = get();
    const edge: FlowEdge = {
      id: `edge_${Date.now().toString(36)}_${edgeSeq++}`,
      source: conn.source,
      target: conn.target,
      sourceHandle: conn.sourceHandle || 'out',
      targetHandle: conn.targetHandle || 'in-0',
      type: 'smart',
    };
    set({
      edges: [...prev.edges, edge],
      changeSeq: prev.changeSeq + 1,
      saveStatus: 'dirty',
    });
    // 新连线改变目标节点的输入来源，清除该节点及下游旧的执行结果。
    clearRunStatesWithDescendants([edge.target]);
  },

  addNode: (node) => {
    const prev = get();
    set({
      nodes: [...prev.nodes.map((n) => ({ ...n, selected: false })), { ...node, selected: true }],
      selectedNodeId: node.id,
      changeSeq: prev.changeSeq + 1,
      saveStatus: 'dirty',
    });
  },

  removeNodes: (ids) => {
    const prev = get();
    const idSet = new Set(ids);
    // 先按删除前的连线找出受影响的下游，删除后其输入已改变，不能沿用旧结果。
    const affected = descendantsOf(ids, prev.edges);
    ids.forEach((id) => affected.add(id));
    const drafts = { ...prev.drafts };
    const baselines = { ...prev.baselines };
    const silentDrafts = { ...prev.silentDrafts };
    ids.forEach((id) => {
      delete drafts[id];
      delete baselines[id];
      delete silentDrafts[id];
    });
    set({
      nodes: prev.nodes.filter((n) => !idSet.has(n.id)),
      edges: prev.edges.filter((e) => !idSet.has(e.source) && !idSet.has(e.target)),
      selectedNodeId: prev.selectedNodeId && idSet.has(prev.selectedNodeId) ? null : prev.selectedNodeId,
      changeSeq: prev.changeSeq + 1,
      saveStatus: 'dirty',
      drafts,
      baselines,
      silentDrafts,
    });
    clearRunStatesByIds(affected);
  },

  updateNodeConfig: (id, config) => {
    const prev = get();
    const node = prev.nodes.find((n) => n.id === id);
    if (!node) return;
    const baseline = prev.baselines[id] || savedDraftOf(node);
    const current = prev.drafts[id] || baseline;
    const next: NodeDraft = { ...current, config };
    const drafts = { ...prev.drafts };
    // 和基线一致时视为回到原值：删掉草稿，脏标记随之消失。
    if (deepEqual(next, baseline)) delete drafts[id];
    else drafts[id] = next;
    const silentDrafts = { ...prev.silentDrafts };
    delete silentDrafts[id];
    set({
      drafts,
      baselines: prev.baselines[id] ? prev.baselines : { ...prev.baselines, [id]: baseline },
      silentDrafts,
    });
  },

  updateNodeConfigSilent: (id, config) => {
    const prev = get();
    const node = prev.nodes.find((n) => n.id === id);
    if (!node) return;
    const baseline = prev.baselines[id] || savedDraftOf(node);
    const current = prev.drafts[id] || baseline;
    const next: NodeDraft = { ...current, config };
    // 用户已有真实修改时，静默归一化只合并进草稿，基线保持不变。
    if (draftDirty(node, current, prev.baselines[id])) {
      set({ drafts: { ...prev.drafts, [id]: next } });
      return;
    }
    // 无真实修改：归一化同时作为新的基线，不产生脏标记，草稿保留在内存中。
    set({
      drafts: { ...prev.drafts, [id]: next },
      baselines: { ...prev.baselines, [id]: { ...next } },
      silentDrafts: { ...prev.silentDrafts, [id]: true },
    });
  },

  updateNodeData: (id, patch) => {
    const prev = get();
    const node = prev.nodes.find((n) => n.id === id);
    if (!node) return;
    const baseline = prev.baselines[id] || savedDraftOf(node);
    const current = prev.drafts[id] || baseline;
    const next: NodeDraft = {
      ...current,
      ...(typeof patch.label === 'string' ? { label: patch.label } : {}),
      ...(typeof patch.color === 'string' ? { color: patch.color } : {}),
    };
    const drafts = { ...prev.drafts };
    if (deepEqual(next, baseline)) delete drafts[id];
    else drafts[id] = next;
    const silentDrafts = { ...prev.silentDrafts };
    delete silentDrafts[id];
    set({
      drafts,
      baselines: prev.baselines[id] ? prev.baselines : { ...prev.baselines, [id]: baseline },
      silentDrafts,
    });
  },

  discardDraft: (id) => {
    const prev = get();
    if (!prev.drafts[id] && !prev.silentDrafts[id]) return;
    const drafts = { ...prev.drafts };
    const silentDrafts = { ...prev.silentDrafts };
    delete drafts[id];
    delete silentDrafts[id];
    set({ drafts, silentDrafts });
  },

  saveNodeDraft: async (id) => {
    const prev = get();
    const draft = prev.drafts[id];
    const node = prev.nodes.find((n) => n.id === id);
    if (!draft || !node) return null;
    if (!draftDirty(node, draft, prev.baselines[id])) {
      if (!prev.silentDrafts[id]) get().discardDraft(id);
      return null;
    }
    const flow = prev.flow;
    if (!flow) return '任务尚未加载完成，请稍后重试';
    const prevNodes = prev.nodes;
    const prevDrafts = prev.drafts;
    const prevBaselines = prev.baselines;
    const prevSilent = prev.silentDrafts;
    const mergedNodes = prevNodes.map((n) =>
      n.id === id
        ? { ...n, data: { ...n.data, config: draft.config, label: draft.label, color: draft.color } }
        : n,
    );
    const drafts = { ...prevDrafts };
    const silentDrafts = { ...prevSilent };
    delete drafts[id];
    delete silentDrafts[id];
    // 其余节点的静默归一化结果一并落盘，避免保存单个节点时丢失自动投影等配置。
    const persistSource = withSilentDrafts(mergedNodes, drafts, silentDrafts);
    set({ nodes: mergedNodes, drafts, silentDrafts, saveStatus: 'saving', saveError: null });
    try {
      await saveDag(flow.id, {
        nodes: persistNodes(persistSource),
        edges: prev.edges,
        viewport: prev.viewport,
        dagJson: toDagJson(persistSource, prev.edges),
      });
      set({
        saveStatus: 'saved',
        saveError: null,
        lastSavedAt: nowTime(),
        baselines: { ...prevBaselines, [id]: draft },
      });
      // 配置真正落盘后，该节点及其下游的旧执行结果失效，避免“执行此节点”误判上游已执行。
      clearRunStatesWithDescendants([id]);
      return null;
    } catch (e) {
      // 保存失败：画布回滚到保存前，草稿恢复，保持脏状态。
      set({
        nodes: prevNodes,
        drafts: prevDrafts,
        baselines: prevBaselines,
        silentDrafts: prevSilent,
        saveStatus: prev.saveStatus,
        saveError: null,
      });
      return (e as Error).message || '节点配置保存失败';
    }
  },

  requestSelect: (nextId) => {
    const prev = get();
    const current = prev.selectedNodeId;
    if (current === nextId) return;
    const currentDirty = Boolean(
      current &&
        draftDirty(
          prev.nodes.find((n) => n.id === current),
          prev.drafts[current],
          prev.baselines[current],
        ),
    );
    if (current && currentDirty) {
      set({ pendingDraft: { nextId, mode: 'select' } });
      return;
    }
    // 静默归一化草稿不是用户修改，关闭面板时保留，重开才能继续展示归一化结果。
    if (current && prev.drafts[current] && !prev.silentDrafts[current]) get().discardDraft(current);
    get().setSelected(nextId);
  },

  requestPreview: (nodeId) => {
    previewSeq += 1;
    set({ previewRequest: { nodeId, nonce: previewSeq } });
  },

  consumePreviewRequest: () => set({ previewRequest: null }),

  resolveDraftPrompt: async (action) => {
    const prev = get();
    const pending = prev.pendingDraft;
    if (!pending) return null;
    const current = prev.selectedNodeId;
    const currentDirty = Boolean(
      current &&
        draftDirty(
          prev.nodes.find((n) => n.id === current),
          prev.drafts[current],
          prev.baselines[current],
        ),
    );
    if (pending.mode === 'action') {
      set({ pendingDraft: null });
      const resolve = draftActionResolve;
      draftActionResolve = null;
      if (action === 'cancel' || !current || !currentDirty) {
        resolve?.(false);
        return null;
      }
      if (action === 'save') {
        const err = await get().saveNodeDraft(current);
        if (err) {
          resolve?.(false);
          return err;
        }
      } else {
        get().discardDraft(current);
      }
      resolve?.(true);
      return null;
    }
    set({ pendingDraft: null });
    if (action === 'cancel' || !current || !currentDirty) {
      if (action !== 'cancel' && pending.nextId !== current) get().setSelected(pending.nextId);
      return null;
    }
    if (action === 'save') {
      const err = await get().saveNodeDraft(current);
      if (err) return err;
    } else {
      get().discardDraft(current);
    }
    get().setSelected(pending.nextId);
    return null;
  },

  whenDraftsResolved: () => {
    const prev = get();
    const current = prev.selectedNodeId;
    const currentDirty = Boolean(
      current &&
        draftDirty(
          prev.nodes.find((n) => n.id === current),
          prev.drafts[current],
          prev.baselines[current],
        ),
    );
    if (!current || !currentDirty) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      draftActionResolve = resolve;
      set({ pendingDraft: { nextId: current, mode: 'action' } });
    });
  },

  requestLeave: (path) => {
    const prev = get();
    if (!dirtyDraftIds(prev.nodes, prev.drafts, prev.baselines).length) return true;
    set({ pendingLeavePath: path });
    return false;
  },

  resolveLeave: async (action) => {
    const prev = get();
    if (!prev.pendingLeavePath) return { go: false };
    if (action === 'cancel') {
      set({ pendingLeavePath: null });
      return { go: false };
    }
    if (action === 'discard') {
      set({ drafts: {}, baselines: {}, silentDrafts: {}, pendingLeavePath: null });
      return { go: true };
    }
    const ids = dirtyDraftIds(prev.nodes, prev.drafts, prev.baselines);
    for (const id of ids) {
      const err = await get().saveNodeDraft(id);
      if (err) return { go: false, error: err };
    }
    set({ pendingLeavePath: null });
    return { go: true };
  },

  setRunStatus: (id, status, rows, progress) => {
    const prev = get();
    const current = prev.nodes.find((n) => n.id === id);
    if (!current) return;
    // 显式传入 rows 时以传入值为准；否则 SUCCESS 沿用原行数，其余状态清空。
    const nextRows =
      status === 'SUCCESS' ? (rows === undefined ? current.data.runRows ?? null : rows) : null;
    // 进度只在 RUNNING 时保留；轮询每 1.5 秒一次，值没变就不触发渲染。
    const nextProgress =
      status === 'RUNNING' && progress
        ? { loaded: Math.max(0, progress.loaded), total: progress.total ?? null }
        : null;
    const prevProgress = current.data.runProgress ?? null;
    const progressSame = prevProgress === nextProgress
      ? true
      : Boolean(
          prevProgress &&
            nextProgress &&
            prevProgress.loaded === nextProgress.loaded &&
            prevProgress.total === nextProgress.total,
        );
    if (
      current.data.runStatus === status &&
      (current.data.runRows ?? null) === nextRows &&
      progressSame
    )
      return;
    const nodes = prev.nodes.map((n) =>
      n.id === id
        ? {
            ...n,
            data: { ...n.data, runStatus: status, runRows: nextRows, runProgress: nextProgress },
          }
        : n,
    );
    set({ nodes });
    const flowId = prev.flow?.id;
    if (!flowId) return;
    const cache = readRunStateCache(flowId);
    if (status && TERMINAL_STATUS.has(status)) {
      const cached = cache[id];
      if (!cached || cached.status !== status || cached.rows !== nextRows) {
        cache[id] = { status, rows: nextRows };
        writeRunStateCache(flowId, cache);
      }
    } else if (cache[id]) {
      // RUNNING / 清空：移除旧终态，避免新一次执行仍显示上一次结果。
      delete cache[id];
      writeRunStateCache(flowId, cache);
    }
  },

  setSelected: (id) => {
    const prev = get();
    set({
      selectedNodeId: id,
      nodes: prev.nodes.map((n) => ({ ...n, selected: n.id === id })),
    });
  },

  setViewport: (viewport) => set({ viewport }),

  setFlowMeta: (patch) => {
    const flow = get().flow;
    if (flow) set({ flow: { ...flow, ...patch } });
  },

  swapJoinInputs: (nodeId) => {
    const prev = get();
    const ins = prev.edges.filter((e) => e.target === nodeId);
    if (ins.length !== 2) return;
    const [a, b] = ins;
    const next = prev.edges.map((e) => {
      if (e.id === a.id) return { ...e, targetHandle: b.targetHandle || 'in-1' };
      if (e.id === b.id) return { ...e, targetHandle: a.targetHandle || 'in-0' };
      return e;
    });
    set({ edges: next, changeSeq: prev.changeSeq + 1, saveStatus: 'dirty' });
    // 左右输入互换会改变 Join 结果，清除该节点及下游旧状态。
    clearRunStatesWithDescendants([nodeId]);
  },

  save: async (force = false) => {
    const { flow, nodes, edges, viewport, changeSeq, saveStatus, drafts, silentDrafts } = get();
    if (!flow) return;
    if (!force && saveStatus === 'saving') return;
    if (!force && changeSeq === 0) return;
    set({ saveStatus: 'saving' });
    // 静默归一化（如 Join 自动投影）并入落盘配置；用户未保存的脏草稿不并入。
    const persistSource = withSilentDrafts(nodes, drafts, silentDrafts);
    try {
      await saveDag(flow.id, {
        nodes: persistNodes(persistSource),
        edges,
        viewport,
        dagJson: toDagJson(persistSource, edges),
      });
      set({
        saveStatus: 'saved',
        saveError: null,
        lastSavedAt: nowTime(),
        changeSeq: get().changeSeq,
      });
    } catch (e) {
      set({ saveStatus: 'error', saveError: (e as Error).message || '画布保存失败' });
    }
  },
  };
});
