import type { ReactNode } from 'react';
import {
  ApartmentOutlined,
  DatabaseOutlined,
  FilterOutlined,
  FunctionOutlined,
  SwapOutlined,
  MergeCellsOutlined,
  ExportOutlined,
  RetweetOutlined,
  CalculatorOutlined,
  CodeOutlined,
  HighlightOutlined,
  SortAscendingOutlined,
  SplitCellsOutlined,
  UnorderedListOutlined,
  TagsOutlined,
  CopyOutlined,
  ColumnHeightOutlined,
  VerticalAlignBottomOutlined,
  DiffOutlined,
  RobotOutlined,
} from '@ant-design/icons';
import type { FlowNodeKind } from '../types';

export interface NodeMeta {
  kind: FlowNodeKind;
  label: string;
  enLabel: string;
  desc: string;
  color: string;
  icon: ReactNode;
  tint: string;
}

export const NODE_META: Record<FlowNodeKind, NodeMeta> = {
  source: {
    kind: 'source',
    label: '数据源',
    enLabel: 'SOURCE',
    desc: '从数据表读取数据',
    color: '#E8F0FE',
    tint: '#2563EB',
    icon: <DatabaseOutlined />,
  },
  filter: {
    kind: 'filter',
    label: 'Filter',
    enLabel: 'FILTER',
    desc: '字段投影、条件过滤、排序',
    color: '#FFF3E0',
    tint: '#D97706',
    icon: <FilterOutlined />,
  },
  convert: {
    kind: 'convert',
    label: '类型转换',
    enLabel: 'CONVERT',
    desc: '按字段声明目标类型并生成 CAST 表达式',
    color: '#FCE7F3',
    tint: '#DB2777',
    icon: <RetweetOutlined />,
  },
  calculator: {
    kind: 'calculator',
    label: '简单公式计算列',
    enLabel: 'CALCULATOR',
    desc: 'A、B、C 固定运算，行级追加新字段',
    color: '#FEF3C7',
    tint: '#B45309',
    icon: <CalculatorOutlined />,
  },
  formula: {
    kind: 'formula',
    label: '自由公式计算列',
    enLabel: 'FORMULA',
    desc: '自由表达式，行级追加新字段',
    color: '#EEF2FF',
    tint: '#4F46E5',
    icon: <CodeOutlined />,
  },
  replaceNull: {
    kind: 'replaceNull',
    label: '替换缺失值',
    enLabel: 'REPLACE NULL',
    desc: '按字段替换 NULL，支持统计值填充',
    color: '#FFEDD5',
    tint: '#C2410C',
    icon: <HighlightOutlined />,
  },
  sortRows: {
    kind: 'sortRows',
    label: '排序',
    enLabel: 'SORT ROWS',
    desc: '顺序列、简单排序、组内排名',
    color: '#E0F2FE',
    tint: '#0369A1',
    icon: <SortAscendingOutlined />,
  },
  splitFields: {
    kind: 'splitFields',
    label: '拆分字段为多列',
    enLabel: 'SPLIT FIELDS',
    desc: '按分隔符横向拆分，行数不变',
    color: '#EDE9FE',
    tint: '#6D28D9',
    icon: <SplitCellsOutlined />,
  },
  splitFieldsToRows: {
    kind: 'splitFieldsToRows',
    label: '拆分字段为多行',
    enLabel: 'SPLIT TO ROWS',
    desc: '按分隔符纵向炸裂，行数变多',
    color: '#CCFBF1',
    tint: '#0F766E',
    icon: <UnorderedListOutlined />,
  },
  valueMapper: {
    kind: 'valueMapper',
    label: '值映射',
    enLabel: 'VALUE MAPPER',
    desc: '按字段把原值映射为新值',
    color: '#FEF9C3',
    tint: '#A16207',
    icon: <TagsOutlined />,
  },
  uniqueRows: {
    kind: 'uniqueRows',
    label: '行去重',
    enLabel: 'UNIQUE ROWS',
    desc: '按关键字段去重，可保留第一条',
    color: '#FFE4E6',
    tint: '#BE123C',
    icon: <CopyOutlined />,
  },
  columnsToRows: {
    kind: 'columnsToRows',
    label: '列转行',
    enLabel: 'COLUMNS TO ROWS',
    desc: '多个值字段纵向展开为行',
    color: '#DBEAFE',
    tint: '#1D4ED8',
    icon: <ColumnHeightOutlined />,
  },
  rowsToColumns: {
    kind: 'rowsToColumns',
    label: '行转列',
    enLabel: 'ROWS TO COLUMNS',
    desc: '透视取值横向展开为列',
    color: '#F5F3FF',
    tint: '#7C3AED',
    icon: <VerticalAlignBottomOutlined />,
  },
  replaceInString: {
    kind: 'replaceInString',
    label: '替换字符串',
    enLabel: 'REPLACE IN STRING',
    desc: '字面量或正则替换文本，可原地或新增列',
    color: '#ECFEFF',
    tint: '#0E7490',
    icon: <DiffOutlined />,
  },
  llm: {
    kind: 'llm',
    label: '大模型',
    enLabel: 'LLM',
    desc: '按行调用大模型，输出标准枚举字段',
    color: '#F3E8FF',
    tint: '#9333EA',
    icon: <RobotOutlined />,
  },
  groupBy: {
    kind: 'groupBy',
    label: 'Group By',
    enLabel: 'GROUP BY',
    desc: '分组、聚合、HAVING',
    color: '#E6F7EE',
    tint: '#16A34A',
    icon: <FunctionOutlined />,
  },
  join: {
    kind: 'join',
    label: 'Join',
    enLabel: 'JOIN',
    desc: '双流关联，等值 + 非等值',
    color: '#F3E8FF',
    tint: '#8B5CF6',
    icon: <SwapOutlined />,
  },
  union: {
    kind: 'union',
    label: 'Union',
    enLabel: 'UNION',
    desc: '多流合并，按名/按位置',
    color: '#E0F7FA',
    tint: '#0891B2',
    icon: <MergeCellsOutlined />,
  },
  sink: {
    kind: 'sink',
    label: 'Sink',
    enLabel: 'SINK',
    desc: '写入目标库业务表',
    color: '#E6F7EE',
    tint: '#16A34A',
    icon: <ExportOutlined />,
  },
};

/**
 * 四类算子配色（需求-2026-12-10 §4）。
 * 以现有算子色为基准：字段处理=过滤橙、关联聚合=Group By 绿、
 * 行列转换=值映射金、数据输出=大模型紫；source 保持蓝色。
 * 具体浅/深色底与边框在 global.css 的 .node-cat--* 中派生。
 */
export type CategoryKey = 'source' | 'aggregate' | 'pivot' | 'field' | 'output';

export interface CategoryMeta {
  key: CategoryKey;
  label: string;
  accent: string;
  deep: string;
  /** 浅色底：用于节点填充、类别圆和配置面板图标底。 */
  soft: string;
  icon: ReactNode;
}

export const CATEGORY_META: Record<CategoryKey, CategoryMeta> = {
  source: { key: 'source', label: '数据源', accent: '#2563EB', deep: '#1D4ED8', soft: '#E8F0FE', icon: <DatabaseOutlined /> },
  aggregate: { key: 'aggregate', label: '关联聚合', accent: '#16A34A', deep: '#15803D', soft: '#E6F7EE', icon: <ApartmentOutlined /> },
  pivot: { key: 'pivot', label: '行列转换', accent: '#A16207', deep: '#854D0E', soft: '#F8F1D9', icon: <RetweetOutlined /> },
  /** 字段处理标识色按用户指定改为 #E8F0FE（浅蓝）；该色过浅，文字/图标/描边统一用深蓝保证可读。 */
  field: { key: 'field', label: '字段处理', accent: '#E8F0FE', deep: '#1E3A8A', soft: '#E8F0FE', icon: <FilterOutlined /> },
  output: { key: 'output', label: '数据输出', accent: '#9333EA', deep: '#7E22CE', soft: '#F3EAFD', icon: <ExportOutlined /> },
};

const NODE_CATEGORY: Record<FlowNodeKind, CategoryKey> = {
  source: 'source',
  join: 'aggregate',
  union: 'aggregate',
  groupBy: 'aggregate',
  columnsToRows: 'pivot',
  rowsToColumns: 'pivot',
  splitFields: 'pivot',
  splitFieldsToRows: 'pivot',
  filter: 'field',
  convert: 'field',
  calculator: 'field',
  formula: 'field',
  replaceNull: 'field',
  replaceInString: 'field',
  valueMapper: 'field',
  uniqueRows: 'field',
  sortRows: 'field',
  llm: 'field',
  sink: 'output',
};

export function nodeCategory(kind: FlowNodeKind): CategoryKey {
  return NODE_CATEGORY[kind] || 'field';
}

/** 画布、左侧节点库、右键菜单、MiniMap 统一按 kind 推导类别色，旧流程无需迁移。 */
export function nodeAccent(kind: FlowNodeKind): string {
  return CATEGORY_META[nodeCategory(kind)].accent;
}

/** 圆形节点根节点上的类别类名，用于取 CSS 变量。 */
export function nodeCategoryClass(kind: FlowNodeKind): string {
  return `node-cat--${nodeCategory(kind)}`;
}

export interface PaletteGroup {
  key: string;
  label: string;
  kinds: FlowNodeKind[];
  /** 算子排列方向：ltr 标题在左、算子向右展开；rtl 标题在最右、算子向左展开。 */
  direction: 'ltr' | 'rtl';
}

/** 节点库四组顺序，见 需求-2026-11-27 §1。 */
export const NODE_GROUPS: PaletteGroup[] = [
  { key: 'aggregate', label: '关联聚合', kinds: ['join', 'union', 'groupBy'], direction: 'ltr' },
  {
    key: 'pivot',
    label: '行列转换',
    kinds: ['columnsToRows', 'rowsToColumns', 'splitFields', 'splitFieldsToRows'],
    direction: 'rtl',
  },
  {
    key: 'field',
    label: '字段处理',
    kinds: [
      'filter',
      'convert',
      'calculator',
      'formula',
      'replaceNull',
      'replaceInString',
      'valueMapper',
      'uniqueRows',
      'sortRows',
      'llm',
    ],
    direction: 'ltr',
  },
  { key: 'output', label: '数据输出', kinds: ['sink'], direction: 'rtl' },
];

export interface PaletteRow {
  left: string;
  right?: string;
}

/** 两行方向布局：第一行「关联聚合 → | ← 行列转换」，第二行「字段处理 → | ← 数据输出」。 */
export const PALETTE_ROWS: PaletteRow[] = [
  { left: 'aggregate', right: 'pivot' },
  { left: 'field', right: 'output' },
];

export const NODE_PALETTE: FlowNodeKind[] = NODE_GROUPS.flatMap((g) => g.kinds);

export const NODE_COLORS = [
  '#E8F0FE',
  '#FFF3E0',
  '#E6F7EE',
  '#F3E8FF',
  '#FDE8E8',
  '#E0F7FA',
  '#FFF8E1',
  '#ECEFF1',
];

export const DEFAULT_NODE_NAME: Record<FlowNodeKind, string> = {
  source: 'source',
  filter: 'filter',
  convert: 'convert',
  calculator: '简单公式计算列',
  formula: '自由公式计算列',
  replaceNull: '替换缺失值',
  sortRows: '排序',
  splitFields: '拆分字段为多列',
  splitFieldsToRows: '拆分字段为多行',
  valueMapper: '值映射',
  uniqueRows: '行去重',
  columnsToRows: '列转行',
  rowsToColumns: '行转列',
  replaceInString: '替换字符串',
  llm: '大模型',
  groupBy: 'group_by',
  join: 'join',
  union: 'union',
  sink: 'sink',
};
