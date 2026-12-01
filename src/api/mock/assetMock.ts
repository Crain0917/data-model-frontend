import type {
  AssetCatalog,
  AssetField,
  AssetTableDetail,
  AssetTableSummary,
  AssetTreeNode,
} from '../asset';
import { datasourceMock, mockColumnsOf } from './datasourceMock';

interface MockAssetState {
  catalogs: AssetCatalog[];
  tables: AssetTableDetail[];
}

const STORE_KEY = 'astryx.mock.assets.v1';

let seq = 1010;

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function now(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}:${pad(d.getSeconds())}`;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function buildFields(
  tableId: string,
  sourceTable: string,
  overrides: Record<string, string | null> = {},
): AssetField[] {
  return mockColumnsOf(sourceTable).map((column, index) => {
    const sourceComment = column.comment ?? null;
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, column.name);
    const comment = hasOverride ? overrides[column.name] : null;
    return {
      id: `${tableId}_f${index + 1}`,
      columnName: column.name,
      columnType: column.type,
      sourceType: null,
      sourceComment,
      displayComment: comment ?? sourceComment,
      comment,
    };
  });
}

function seedState(): MockAssetState {
  const catalogs: AssetCatalog[] = [
    { id: 'c_sales', name: '销售主题', parentId: null, tableCount: 2 },
    { id: 'c_sales_detail', name: '销售明细', parentId: 'c_sales', tableCount: 1 },
    { id: 'c_users', name: '用户主题', parentId: null, tableCount: 2 },
    { id: 'c_finance', name: '财务主题', parentId: null, tableCount: 0 },
  ];

  const make = (
    id: string,
    catalogId: string,
    displayName: string,
    dataSourceId: number,
    dataSourceName: string,
    dbName: string,
    sourceTable: string,
    updateTime: string,
    overrides?: Record<string, string | null>,
  ): AssetTableDetail => {
    const fields = buildFields(id, sourceTable, overrides);
    return {
      id,
      catalogId,
      displayName,
      dataSourceId,
      dataSourceName,
      dbName,
      sourceTable,
      columnCount: fields.length,
      updateTime,
      fields,
    };
  };

  const tables: AssetTableDetail[] = [
    make('1001', 'c_sales', '订单明细', 1, 'ods_doris_prod', 'data_model', 'orders', '2026-11-30 16:42:10', {
      order_id: '订单编号',
    }),
    make('1002', 'c_sales', '订单备份', 1, 'ods_doris_prod', 'data_model', 'orders_bak', '2026-11-29 10:18:55'),
    make(
      '1003',
      'c_sales_detail',
      '城市订单汇总',
      1,
      'ods_doris_prod',
      'data_model',
      'dws_order_summary',
      '2026-11-30 09:06:31',
    ),
    make('1004', 'c_users', '用户画像', 2, 'mysql_biz', 'data_model', 'users', '2026-11-30 14:27:08', {
      cust_name: '客户姓名',
    }),
    make('1005', 'c_users', '城市维度', 1, 'ods_doris_prod', 'data_model', 'dim_city', '2026-11-28 18:32:44'),
  ];

  return { catalogs, tables };
}

function load(): MockAssetState {
  const raw = localStorage.getItem(STORE_KEY);
  if (!raw) {
    const seeded = seedState();
    localStorage.setItem(STORE_KEY, JSON.stringify(seeded));
    return seeded;
  }
  try {
    const parsed = JSON.parse(raw) as MockAssetState;
    if (!Array.isArray(parsed.catalogs) || !Array.isArray(parsed.tables)) return seedState();
    return parsed;
  } catch {
    return seedState();
  }
}

function save(state: MockAssetState) {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

function delay<T>(value: T, ms = 240): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

function summaryOf(table: AssetTableDetail): AssetTableSummary {
  const { fields: _fields, ...summary } = table;
  return summary;
}

function findCatalog(state: MockAssetState, id: string): AssetCatalog | undefined {
  return state.catalogs.find((c) => c.id === id);
}

function siblingNames(state: MockAssetState, parentId: string | null, excludeId?: string) {
  return state.catalogs
    .filter((c) => (c.parentId ?? null) === parentId && c.id !== excludeId)
    .map((c) => c.name.trim().toLowerCase());
}

function descendantIds(state: MockAssetState, id: string): string[] {
  const ids = [id];
  const walk = (parent: string) => {
    state.catalogs
      .filter((c) => c.parentId === parent)
      .forEach((child) => {
        ids.push(child.id);
        walk(child.id);
      });
  };
  walk(id);
  return ids;
}

function recomputeCatalogCounts(state: MockAssetState) {
  state.catalogs.forEach((catalog) => {
    catalog.tableCount = state.tables.filter((t) => t.catalogId === catalog.id).length;
  });
}

async function dataSourceMeta(id: number): Promise<{ name: string; dbName: string | null }> {
  try {
    const res = await datasourceMock.list({ page: 1, size: 500 });
    const ds = res.list.find((item) => item.id === id);
    return { name: ds?.name || `数据源 ${id}`, dbName: ds?.dbName || null };
  } catch {
    return { name: `数据源 ${id}`, dbName: null };
  }
}

export const assetMock = {
  async catalogs(): Promise<AssetCatalog[]> {
    const state = load();
    return delay(state.catalogs.map((c) => ({ ...c })));
  },

  async createCatalog(name: string, parentId?: string | null): Promise<AssetCatalog> {
    const state = load();
    const trimmed = name.trim();
    if (!trimmed) throw new Error('目录名称不能为空');
    const parent = parentId ? findCatalog(state, parentId) : null;
    if (parentId && !parent) throw new Error('上级目录不存在');
    if (siblingNames(state, parentId ?? null).includes(trimmed.toLowerCase())) {
      throw new Error('同一层级下已存在同名目录');
    }
    const catalog: AssetCatalog = {
      id: `c_${Date.now().toString(36)}`,
      name: trimmed,
      parentId: parentId ?? null,
      tableCount: 0,
    };
    state.catalogs.push(catalog);
    save(state);
    return delay({ ...catalog });
  },

  async renameCatalog(id: string, name: string): Promise<void> {
    const state = load();
    const catalog = findCatalog(state, id);
    if (!catalog) throw new Error('目录不存在');
    const trimmed = name.trim();
    if (!trimmed) throw new Error('目录名称不能为空');
    if (siblingNames(state, catalog.parentId ?? null, id).includes(trimmed.toLowerCase())) {
      throw new Error('同一层级下已存在同名目录');
    }
    catalog.name = trimmed;
    save(state);
    return delay(undefined);
  },

  async removeCatalog(id: string): Promise<void> {
    const state = load();
    if (!findCatalog(state, id)) throw new Error('目录不存在');
    const ids = new Set(descendantIds(state, id));
    state.catalogs = state.catalogs.filter((c) => !ids.has(c.id));
    state.tables = state.tables.filter((t) => !ids.has(t.catalogId));
    save(state);
    return delay(undefined);
  },

  async tables(catalogId: string): Promise<AssetTableSummary[]> {
    const state = load();
    if (!findCatalog(state, catalogId)) throw new Error('目录不存在');
    const list = state.tables
      .filter((t) => t.catalogId === catalogId)
      .sort((a, b) => b.updateTime.localeCompare(a.updateTime))
      .map(summaryOf);
    return delay(list);
  },

  async importTable(
    catalogId: string,
    dataSourceId: number,
    tableName: string,
  ): Promise<AssetTableSummary> {
    const state = load();
    if (!findCatalog(state, catalogId)) throw new Error('请先选择资产目录');
    if (!tableName) throw new Error('源表名称为空');
    if (state.tables.some((t) => t.catalogId === catalogId && t.dataSourceId === dataSourceId && t.sourceTable === tableName)) {
      throw new Error('该表已在当前目录中');
    }
    const meta = await dataSourceMeta(dataSourceId);
    seq += 1;
    const id = String(seq);
    const fields = buildFields(id, tableName);
    const table: AssetTableDetail = {
      id,
      catalogId,
      displayName: tableName,
      dataSourceId,
      dataSourceName: meta.name,
      dbName: meta.dbName,
      sourceTable: tableName,
      columnCount: fields.length,
      updateTime: now(),
      fields,
    };
    state.tables.push(table);
    recomputeCatalogCounts(state);
    save(state);
    return delay(summaryOf(table));
  },

  async detail(id: string): Promise<AssetTableDetail> {
    const state = load();
    const table = state.tables.find((t) => t.id === id);
    if (!table) throw new Error('资产表不存在');
    return delay(clone(table));
  },

  async updateTable(id: string, patch: { displayName?: string; catalogId?: string }): Promise<void> {
    const state = load();
    const table = state.tables.find((t) => t.id === id);
    if (!table) throw new Error('资产表不存在');
    if (patch.displayName != null) {
      const trimmed = patch.displayName.trim();
      if (!trimmed) throw new Error('展示名称不能为空');
      table.displayName = trimmed;
    }
    if (patch.catalogId && patch.catalogId !== table.catalogId) {
      if (!findCatalog(state, patch.catalogId)) throw new Error('目标目录不存在');
      table.catalogId = patch.catalogId;
    }
    table.updateTime = now();
    recomputeCatalogCounts(state);
    save(state);
    return delay(undefined);
  },

  async deleteTable(id: string): Promise<void> {
    const state = load();
    const before = state.tables.length;
    state.tables = state.tables.filter((t) => t.id !== id);
    if (state.tables.length === before) throw new Error('资产表不存在');
    recomputeCatalogCounts(state);
    save(state);
    return delay(undefined);
  },

  async refreshTable(id: string): Promise<AssetTableDetail> {
    const state = load();
    const table = state.tables.find((t) => t.id === id);
    if (!table) throw new Error('资产表不存在');
    const columns = mockColumnsOf(table.sourceTable);
    const previous = new Map(table.fields.map((f) => [f.columnName.toLowerCase(), f]));
    const fields = columns.map((column, index) => {
      const old = previous.get(column.name.toLowerCase());
      const sourceComment = column.comment ?? null;
      const comment = old?.comment ?? null;
      return {
        id: old?.id || `${table.id}_f${index + 1}`,
        columnName: column.name,
        columnType: column.type,
        sourceType: old?.sourceType ?? null,
        sourceComment,
        displayComment: comment ?? sourceComment,
        comment,
      };
    });
    table.fields = fields;
    table.columnCount = fields.length;
    table.updateTime = now();
    save(state);
    return delay(clone(table));
  },

  async updateField(fieldId: string, comment: string | null): Promise<AssetField | null> {
    const state = load();
    for (const table of state.tables) {
      const field = table.fields.find((f) => f.id === fieldId);
      if (!field) continue;
      const trimmed = comment == null ? null : comment.trim();
      field.comment = trimmed ? trimmed : null;
      field.displayComment = field.comment ?? field.sourceComment ?? null;
      table.updateTime = now();
      save(state);
      return delay(clone(field));
    }
    throw new Error('字段不存在');
  },

  async tree(): Promise<AssetTreeNode[]> {
    const state = load();
    const build = (parentId: string | null): AssetTreeNode[] =>
      state.catalogs
        .filter((c) => (c.parentId ?? null) === parentId)
        .map((catalog) => ({
          ...catalog,
          tables: state.tables
            .filter((t) => t.catalogId === catalog.id)
            .sort((a, b) => b.updateTime.localeCompare(a.updateTime))
            .map(summaryOf),
          children: build(catalog.id),
        }));
    return delay(build(null));
  },
};
