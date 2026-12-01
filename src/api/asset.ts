import { http } from './http';
import { USE_MOCK } from './datasource';
import { assetMock } from './mock/assetMock';

export interface AssetCatalog {
  id: string;
  name: string;
  parentId?: string | null;
  tableCount: number;
}

export interface AssetTableSummary {
  id: string;
  catalogId: string;
  displayName: string;
  dataSourceId: number;
  dataSourceName: string;
  dbName?: string | null;
  sourceTable: string;
  columnCount: number;
  updateTime: string;
}

export interface AssetField {
  id: string;
  columnName: string;
  columnType: string;
  sourceType?: string | null;
  sourceComment?: string | null;
  /** 生效的展示注释：用户自定义优先，否则取源注释。 */
  displayComment?: string | null;
  /** 用户自定义注释；null/缺省表示沿用源注释。 */
  comment?: string | null;
}

export interface AssetTableDetail extends AssetTableSummary {
  fields: AssetField[];
}

export interface AssetTreeNode extends AssetCatalog {
  children?: AssetTreeNode[];
  tables?: AssetTableSummary[];
}

type Raw = Record<string, unknown>;

function str(value: unknown, fallback = ''): string {
  return value == null ? fallback : String(value);
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeCatalog(raw: Raw): AssetCatalog {
  return {
    id: str(raw.id),
    name: str(raw.name, '未命名目录'),
    parentId:
      raw.parentId == null
        ? raw.parent_id == null
          ? null
          : str(raw.parent_id)
        : str(raw.parentId),
    tableCount: num(raw.tableCount ?? raw.table_count, 0),
  };
}

function normalizeTable(raw: Raw): AssetTableSummary {
  return {
    id: str(raw.id),
    catalogId: str(raw.catalogId ?? raw.catalog_id),
    displayName: str(raw.displayName ?? raw.display_name, '未命名资产'),
    dataSourceId: num(raw.dataSourceId ?? raw.data_source_id, 0),
    dataSourceName: str(raw.dataSourceName ?? raw.data_source_name, '—'),
    dbName:
      raw.dbName == null
        ? raw.db_name == null
          ? null
          : str(raw.db_name)
        : str(raw.dbName),
    sourceTable: str(raw.sourceTable ?? raw.source_table),
    columnCount: num(raw.columnCount ?? raw.column_count, 0),
    updateTime: str(raw.updateTime ?? raw.update_time),
  };
}

function optionalStr(value: unknown): string | null {
  return value == null || value === '' ? null : String(value);
}

function normalizeField(raw: Raw): AssetField {
  const sourceComment = optionalStr(raw.sourceComment ?? raw.source_comment);
  const hasDisplayKey = raw.displayComment !== undefined || raw.display_comment !== undefined;
  const displayComment = optionalStr(raw.displayComment ?? raw.display_comment);
  const effective = optionalStr(raw.comment);
  // 后端约定：displayComment 是用户自定义注释（null 表示沿用源注释），
  // comment 是最终展示值。前端统一用 comment 表示“自定义覆盖”，displayComment 表示生效注释。
  const override = hasDisplayKey ? displayComment : effective && effective !== sourceComment ? effective : null;
  return {
    id: str(raw.id),
    columnName: str(raw.columnName ?? raw.column_name),
    columnType: str(raw.columnType ?? raw.column_type),
    sourceType: optionalStr(raw.sourceType ?? raw.source_type),
    sourceComment,
    displayComment: effective ?? displayComment ?? sourceComment,
    comment: override,
  };
}

function normalizeTree(raw: Raw): AssetTreeNode {
  const catalog = normalizeCatalog(raw);
  const childrenRaw = Array.isArray(raw.children) ? (raw.children as Raw[]) : [];
  const tablesRaw = Array.isArray(raw.tables) ? (raw.tables as Raw[]) : [];
  return {
    ...catalog,
    children: childrenRaw.map(normalizeTree),
    tables: tablesRaw.map(normalizeTable),
  };
}

export async function listAssetCatalogs(): Promise<AssetCatalog[]> {
  if (USE_MOCK) return assetMock.catalogs();
  const raw = (await http.get('/asset/catalogs')) as unknown as Raw[] | { list?: Raw[] };
  const list = Array.isArray(raw) ? raw : raw.list || [];
  return list.map(normalizeCatalog);
}

export async function createAssetCatalog(name: string, parentId?: string | null): Promise<AssetCatalog> {
  if (USE_MOCK) return assetMock.createCatalog(name, parentId);
  const raw = (await http.post('/asset/catalogs', {
    name,
    ...(parentId ? { parentId } : {}),
  })) as unknown as Raw;
  return normalizeCatalog(raw || {});
}

export async function updateAssetCatalog(id: string, name: string): Promise<void> {
  if (USE_MOCK) return assetMock.renameCatalog(id, name);
  await http.put(`/asset/catalogs/${id}`, { name });
}

export async function deleteAssetCatalog(id: string): Promise<void> {
  if (USE_MOCK) return assetMock.removeCatalog(id);
  await http.delete(`/asset/catalogs/${id}`);
}

export async function listAssetTables(catalogId: string): Promise<AssetTableSummary[]> {
  if (USE_MOCK) return assetMock.tables(catalogId);
  const raw = (await http.get('/asset/tables', { params: { catalogId } })) as unknown as
    | Raw[]
    | { list?: Raw[] };
  const list = Array.isArray(raw) ? raw : raw.list || [];
  return list.map(normalizeTable);
}

export async function importAssetTable(
  catalogId: string,
  dataSourceId: number,
  tableName: string,
): Promise<AssetTableSummary> {
  if (USE_MOCK) return assetMock.importTable(catalogId, dataSourceId, tableName);
  const raw = (await http.post('/asset/tables', {
    catalogId,
    dataSourceId,
    tableName,
  })) as unknown as Raw;
  return normalizeTable(raw || {});
}

export async function getAssetTable(id: string): Promise<AssetTableDetail> {
  if (USE_MOCK) return assetMock.detail(id);
  const raw = (await http.get(`/asset/tables/${id}`)) as unknown as Raw;
  const fields = Array.isArray(raw?.fields) ? (raw.fields as Raw[]) : [];
  return { ...normalizeTable(raw || {}), fields: fields.map(normalizeField) };
}

export async function updateAssetTable(
  id: string,
  patch: { displayName?: string; catalogId?: string },
): Promise<void> {
  if (USE_MOCK) return assetMock.updateTable(id, patch);
  await http.put(`/asset/tables/${id}`, patch);
}

export async function deleteAssetTable(id: string): Promise<void> {
  if (USE_MOCK) return assetMock.deleteTable(id);
  await http.delete(`/asset/tables/${id}`);
}

export async function refreshAssetTable(id: string): Promise<AssetTableDetail> {
  if (USE_MOCK) return assetMock.refreshTable(id);
  const raw = (await http.post(`/asset/tables/${id}/refresh`)) as unknown as Raw;
  if (raw && Array.isArray(raw.fields)) {
    const fields = raw.fields as Raw[];
    return { ...normalizeTable(raw), fields: fields.map(normalizeField) };
  }
  return getAssetTable(id);
}

export async function updateAssetField(id: string, comment: string | null): Promise<AssetField | null> {
  if (USE_MOCK) return assetMock.updateField(id, comment);
  const raw = (await http.put(`/asset/fields/${id}`, { comment })) as unknown as Raw | null;
  return raw ? normalizeField(raw) : null;
}

export async function getAssetTree(): Promise<AssetTreeNode[]> {
  if (USE_MOCK) return assetMock.tree();
  const raw = (await http.get('/asset/tree')) as unknown as
    | Raw[]
    | { list?: Raw[]; children?: Raw[] };
  if (Array.isArray(raw)) return raw.map(normalizeTree);
  // 后端返回一个合成根节点：{ id: null, children: [...] }，前端只要根下的目录。
  if (Array.isArray(raw?.children)) return raw.children.map(normalizeTree);
  const list = Array.isArray(raw?.list) ? raw.list : [];
  return list.map(normalizeTree);
}
