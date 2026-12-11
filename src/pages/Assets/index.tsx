import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type Key } from 'react';
import {
  Alert,
  App,
  Button,
  Dropdown,
  Empty,
  Input,
  Modal,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Tree,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { DataNode } from 'antd/es/tree';
import {
  ApartmentOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  EditOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  InboxOutlined,
  LoadingOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoreOutlined,
  PlusOutlined,
  ProfileOutlined,
  ReloadOutlined,
  SearchOutlined,
  TableOutlined,
} from '@ant-design/icons';
import {
  createAssetCatalog,
  deleteAssetCatalog,
  deleteAssetTable,
  getAssetTree,
  importAssetTable,
  listAssetCatalogs,
  listAssetTables,
  updateAssetCatalog,
  updateAssetTable,
} from '../../api/asset';
import type { AssetCatalog, AssetTableSummary, AssetTreeNode } from '../../api/asset';
import { listDataSources, USE_MOCK } from '../../api/datasource';
import type { DataSource } from '../../types';
import DataSourceTree from '../../components/DataSourceTree';
import EmptyState from '../../components/EmptyState';
import AssetFieldDrawer from './AssetFieldDrawer';

interface ImportPayload {
  dataSourceId: number;
  dataSourceName?: string;
  dbName?: string;
  tableName: string;
}

type CatalogModal =
  | { mode: 'create'; parentId: string | null; name: string }
  | { mode: 'rename'; catalog: AssetCatalog; name: string };

function hasAssetDrag(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes('application/x-asset-source-table');
}

function readAssetDrop(event: DragEvent<HTMLElement>): ImportPayload | null {
  const raw = event.dataTransfer.getData('application/x-asset-source-table');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const dataSourceId = Number(parsed.dataSourceId);
    const tableName = String(parsed.tableName || '');
    if (!dataSourceId || !tableName) return null;
    return {
      dataSourceId,
      tableName,
      dataSourceName: parsed.dataSourceName == null ? undefined : String(parsed.dataSourceName),
      dbName: parsed.dbName == null ? undefined : String(parsed.dbName),
    };
  } catch {
    return null;
  }
}

function catalogTreeIds(list: AssetCatalog[], parentId: string | null = null): string[] {
  const ids: string[] = [];
  list
    .filter((c) => (c.parentId ?? null) === parentId)
    .forEach((c) => {
      ids.push(c.id, ...catalogTreeIds(list, c.id));
    });
  return ids;
}

function descendantCatalogIds(list: AssetCatalog[], id: string): string[] {
  const ids = [id];
  const walk = (parent: string) => {
    list
      .filter((c) => c.parentId === parent)
      .forEach((child) => {
        ids.push(child.id);
        walk(child.id);
      });
  };
  walk(id);
  return ids;
}

interface AssetSearchHit {
  table: AssetTableSummary;
  catalogId: string;
  /** 从根目录到命中表所属目录的名称链。 */
  path: string[];
  /** 同一路径的目录 ID，用于点击结果后展开树。 */
  pathIds: string[];
}

/** 纯前端跨目录搜索：只匹配表展示名 / 源表名，目录名不参与匹配。 */
function searchAssetTree(
  nodes: AssetTreeNode[],
  query: string,
  parentPath: string[] = [],
  parentIds: string[] = [],
): AssetSearchHit[] {
  const hits: AssetSearchHit[] = [];
  nodes.forEach((node) => {
    const path = [...parentPath, node.name];
    const pathIds = [...parentIds, node.id];
    (node.tables || []).forEach((table) => {
      if (
        table.displayName.toLowerCase().includes(query) ||
        table.sourceTable.toLowerCase().includes(query)
      ) {
        hits.push({ table, catalogId: node.id, path, pathIds });
      }
    });
    hits.push(...searchAssetTree(node.children || [], query, path, pathIds));
  });
  return hits;
}

export default function AssetsPage() {
  const { message, modal } = App.useApp();
  const [catalogs, setCatalogs] = useState<AssetCatalog[]>([]);
  const [catalogsLoading, setCatalogsLoading] = useState(true);
  const [catalogsError, setCatalogsError] = useState<string | null>(null);
  const [selectedCatalogId, setSelectedCatalogId] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Key[]>([]);

  const [tables, setTables] = useState<AssetTableSummary[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [tablesError, setTablesError] = useState<string | null>(null);

  const [dataSources, setDataSources] = useState<DataSource[]>([]);
  const [dataSourcesLoading, setDataSourcesLoading] = useState(true);
  const [dataSourcesError, setDataSourcesError] = useState<string | null>(null);
  const [sourceCollapsed, setSourceCollapsed] = useState(false);

  const [catalogModal, setCatalogModal] = useState<CatalogModal | null>(null);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [renameTarget, setRenameTarget] = useState<AssetTableSummary | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [drawerTableId, setDrawerTableId] = useState<string | null>(null);

  const [dropCatalogId, setDropCatalogId] = useState<string | null>(null);
  const [tableDragOver, setTableDragOver] = useState(false);
  const [importing, setImporting] = useState(false);

  // 资产目录搜索：跨目录按表名 / 中文展示名过滤，只读。
  const [assetSearch, setAssetSearch] = useState('');
  const [assetSearchQuery, setAssetSearchQuery] = useState('');
  const [assetTree, setAssetTree] = useState<AssetTreeNode[] | null>(null);
  const [assetTreeLoading, setAssetTreeLoading] = useState(false);
  const [assetTreeError, setAssetTreeError] = useState<string | null>(null);
  // 右侧数据源面板搜索，交给 DataSourceTree 只按已加载表名过滤。
  const [sourceSearch, setSourceSearch] = useState('');

  // 表格区域高度：用于把横向滚动条固定在表格容器底部，表体内部纵向滚动。
  const tableBodyRef = useRef<HTMLDivElement>(null);
  const [tableBodyHeight, setTableBodyHeight] = useState(0);
  useEffect(() => {
    const el = tableBodyRef.current;
    if (!el) return;
    const measure = () => setTableBodyHeight(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const selectedCatalog = catalogs.find((c) => c.id === selectedCatalogId) || null;

  const loadDataSources = useCallback(async () => {
    setDataSourcesLoading(true);
    setDataSourcesError(null);
    try {
      const res = await listDataSources({ page: 1, size: 200 });
      setDataSources(res.list);
    } catch (e) {
      setDataSourcesError((e as Error).message || '数据源加载失败');
      setDataSources([]);
    } finally {
      setDataSourcesLoading(false);
    }
  }, []);

  const loadCatalogs = useCallback(async (preferredId?: string) => {
    setCatalogsLoading(true);
    setCatalogsError(null);
    try {
      const list = await listAssetCatalogs();
      setCatalogs(list);
      setSelectedCatalogId((prev) => {
        if (preferredId && list.some((c) => c.id === preferredId)) return preferredId;
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
      setExpandedKeys((prev) => {
        const all = catalogTreeIds(list).map((id) => `cat:${id}`);
        return prev.length ? Array.from(new Set([...prev, ...all])) : all;
      });
    } catch (e) {
      setCatalogsError((e as Error).message || '资产目录加载失败');
    } finally {
      setCatalogsLoading(false);
    }
  }, []);

  const loadTables = useCallback(async (catalogId: string) => {
    setTablesLoading(true);
    setTablesError(null);
    try {
      const list = await listAssetTables(catalogId);
      setTables(list);
    } catch (e) {
      setTablesError((e as Error).message || '资产表加载失败');
      setTables([]);
    } finally {
      setTablesLoading(false);
    }
  }, []);

  const invalidateAssetTree = useCallback(() => setAssetTree(null), []);

  const loadAssetTree = useCallback(async () => {
    setAssetTreeLoading(true);
    setAssetTreeError(null);
    try {
      setAssetTree(await getAssetTree());
    } catch (e) {
      // 失败时置空数组，避免搜索请求循环重试；用户可点重试。
      setAssetTree([]);
      setAssetTreeError((e as Error).message || '资产搜索数据加载失败');
    } finally {
      setAssetTreeLoading(false);
    }
  }, []);

  // 轻量防抖：只过滤已加载树，点击结果不触发导入或修改。
  useEffect(() => {
    const timer = window.setTimeout(() => setAssetSearchQuery(assetSearch.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [assetSearch]);

  useEffect(() => {
    if (!assetSearchQuery || assetTree !== null) return;
    void loadAssetTree();
  }, [assetSearchQuery, assetTree, loadAssetTree]);

  const assetSearchHits = useMemo(() => {
    if (!assetSearchQuery || !assetTree) return [];
    return searchAssetTree(assetTree, assetSearchQuery.toLowerCase());
  }, [assetTree, assetSearchQuery]);

  const focusAssetHit = (hit: AssetSearchHit) => {
    setSelectedCatalogId(hit.catalogId);
    setExpandedKeys((prev) =>
      Array.from(new Set([...prev, ...hit.pathIds.map((id) => `cat:${id}`)])),
    );
    setDrawerTableId(hit.table.id);
    setAssetSearch('');
    setAssetSearchQuery('');
  };

  useEffect(() => {
    void loadCatalogs();
    void loadDataSources();
  }, [loadCatalogs, loadDataSources]);

  useEffect(() => {
    if (!selectedCatalogId) {
      setTables([]);
      return;
    }
    void loadTables(selectedCatalogId);
  }, [selectedCatalogId, loadTables]);

  const importInto = useCallback(
    async (catalogId: string, payload: ImportPayload) => {
      if (importing) return;
      setImporting(true);
      try {
        await importAssetTable(catalogId, payload.dataSourceId, payload.tableName);
        message.success(`已导入「${payload.tableName}」`);
        invalidateAssetTree();
        const list = await listAssetCatalogs();
        setCatalogs(list);
        setExpandedKeys((prev) => Array.from(new Set([...prev, `cat:${catalogId}`])));
        if (catalogId === selectedCatalogId) {
          await loadTables(catalogId);
        } else {
          setSelectedCatalogId(catalogId);
        }
      } catch (e) {
        message.error((e as Error).message || '导入失败');
      } finally {
        setImporting(false);
        setDropCatalogId(null);
        setTableDragOver(false);
      }
    },
    [importing, invalidateAssetTree, loadTables, message, selectedCatalogId],
  );

  const onCatalogDragOver = (event: DragEvent<HTMLElement>, catalogId: string) => {
    if (!hasAssetDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    if (dropCatalogId !== catalogId) setDropCatalogId(catalogId);
  };

  const onCatalogDrop = (event: DragEvent<HTMLElement>, catalogId: string) => {
    if (!hasAssetDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const payload = readAssetDrop(event);
    setDropCatalogId(null);
    if (payload) void importInto(catalogId, payload);
  };

  const onTableAreaDrop = (event: DragEvent<HTMLElement>) => {
    if (!hasAssetDrag(event)) return;
    event.preventDefault();
    const payload = readAssetDrop(event);
    setTableDragOver(false);
    if (!payload) return;
    if (!selectedCatalog) {
      message.warning('请先选择资产目录');
      return;
    }
    void importInto(selectedCatalog.id, payload);
  };

  const buildCatalogTree = (list: AssetCatalog[], parentId: string | null = null): DataNode[] =>
    list
      .filter((c) => (c.parentId ?? null) === parentId)
      .map((catalog) => {
        const children = buildCatalogTree(list, catalog.id);
        return {
          key: `cat:${catalog.id}`,
          title: (
            <div
              className={`asset-cat-row${dropCatalogId === catalog.id ? ' is-drop-target' : ''}`}
              onDragOver={(event) => onCatalogDragOver(event, catalog.id)}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node)) return;
                if (dropCatalogId === catalog.id) setDropCatalogId(null);
              }}
              onDrop={(event) => onCatalogDrop(event, catalog.id)}
            >
              <FolderOutlined className="asset-cat-icon" />
              <span className="asset-cat-name" title={catalog.name}>
                {catalog.name}
              </span>
              <span className="asset-cat-count">{catalog.tableCount}</span>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    {
                      key: 'create-child',
                      icon: <PlusOutlined />,
                      label: '新建子目录',
                      onClick: () => setCatalogModal({ mode: 'create', parentId: catalog.id, name: '' }),
                    },
                    {
                      key: 'rename',
                      icon: <EditOutlined />,
                      label: '重命名',
                      onClick: () => setCatalogModal({ mode: 'rename', catalog, name: catalog.name }),
                    },
                    { type: 'divider' },
                    {
                      key: 'delete',
                      icon: <DeleteOutlined />,
                      label: '删除目录',
                      danger: true,
                      onClick: () => confirmDeleteCatalog(catalog),
                    },
                  ],
                }}
              >
                <Button
                  className="asset-cat-more"
                  type="text"
                  size="small"
                  icon={<MoreOutlined />}
                  aria-label={`目录 ${catalog.name} 的操作`}
                  onClick={(event) => event.stopPropagation()}
                />
              </Dropdown>
            </div>
          ),
          children: children.length ? children : undefined,
        };
      });

  const catalogTreeData = useMemo(
    () => buildCatalogTree(catalogs),
    // buildCatalogTree 依赖渲染态（拖拽高亮）与目录数据，随两者重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catalogs, dropCatalogId],
  );

  const confirmDeleteCatalog = (catalog: AssetCatalog) => {
    const ids = descendantCatalogIds(catalogs, catalog.id);
    const count = catalogs
      .filter((c) => ids.includes(c.id))
      .reduce((sum, c) => sum + c.tableCount, 0);
    modal.confirm({
      title: `删除目录「${catalog.name}」？`,
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.8, color: 'var(--text-secondary)' }}>
          目录下 {count} 张资产表会一并删除（含子目录），该操作不可撤销。
        </div>
      ),
      okText: '删除目录',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await deleteAssetCatalog(catalog.id);
          message.success('目录已删除');
          invalidateAssetTree();
          const list = await listAssetCatalogs();
          setCatalogs(list);
          const next = list.find((c) => !ids.includes(c.id));
          setSelectedCatalogId(next?.id ?? null);
        } catch (e) {
          message.error((e as Error).message || '删除失败');
        }
      },
    });
  };

  const submitCatalogModal = async () => {
    if (!catalogModal || catalogBusy) return;
    const name = catalogModal.name.trim();
    if (!name) {
      message.warning('请输入目录名称');
      return;
    }
    const parentId = catalogModal.mode === 'create' ? catalogModal.parentId : catalogModal.catalog.parentId ?? null;
    const duplicate = catalogs.some(
      (c) =>
        (c.parentId ?? null) === parentId &&
        c.name.trim().toLowerCase() === name.toLowerCase() &&
        (catalogModal.mode === 'create' || c.id !== catalogModal.catalog.id),
    );
    if (duplicate) {
      message.warning('同一层级下已存在同名目录');
      return;
    }
    setCatalogBusy(true);
    try {
      if (catalogModal.mode === 'create') {
        const created = await createAssetCatalog(name, catalogModal.parentId);
        message.success('目录已创建');
        invalidateAssetTree();
        const list = await listAssetCatalogs();
        setCatalogs(list);
        setSelectedCatalogId(created.id);
        setExpandedKeys((prev) =>
          Array.from(new Set([...prev, `cat:${created.id}`, ...(catalogModal.parentId ? [`cat:${catalogModal.parentId}`] : [])])),
        );
      } else {
        await updateAssetCatalog(catalogModal.catalog.id, name);
        message.success('目录已重命名');
        invalidateAssetTree();
        const list = await listAssetCatalogs();
        setCatalogs(list);
      }
      setCatalogModal(null);
    } catch (e) {
      message.error((e as Error).message || '保存失败');
    } finally {
      setCatalogBusy(false);
    }
  };

  const submitRenameTable = async () => {
    if (!renameTarget || renameBusy) return;
    const name = renameName.trim();
    if (!name) {
      message.warning('请输入展示名称');
      return;
    }
    setRenameBusy(true);
    try {
      await updateAssetTable(renameTarget.id, { displayName: name });
      message.success('展示名称已更新，源表名保持不变');
      invalidateAssetTree();
      setRenameTarget(null);
      if (selectedCatalogId) await loadTables(selectedCatalogId);
      const list = await listAssetCatalogs();
      setCatalogs(list);
    } catch (e) {
      message.error((e as Error).message || '重命名失败');
    } finally {
      setRenameBusy(false);
    }
  };

  const confirmDeleteTable = (table: AssetTableSummary) => {
    modal.confirm({
      title: `删除资产表「${table.displayName}」？`,
      content: '仅删除资产目录中的这条记录，不会删除数据源中的原表。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await deleteAssetTable(table.id);
          message.success('资产表已删除');
          invalidateAssetTree();
          if (selectedCatalogId) await loadTables(selectedCatalogId);
          const list = await listAssetCatalogs();
          setCatalogs(list);
        } catch (e) {
          message.error((e as Error).message || '删除失败');
        }
      },
    });
  };

  const columns: ColumnsType<AssetTableSummary> = [
    {
      title: '展示名称',
      dataIndex: 'displayName',
      width: 220,
      render: (value: string, record) => (
        <div className="asset-table-name-cell">
          <TableOutlined className="asset-table-icon" />
          <div style={{ minWidth: 0 }}>
            <div className="asset-table-name" title={value}>
              {value}
            </div>
            <div className="asset-table-sub">源表 · {record.sourceTable}</div>
          </div>
        </div>
      ),
    },
    {
      title: '源数据源',
      dataIndex: 'dataSourceName',
      width: 160,
      render: (value: string, record) => (
        <div>
          <div className="asset-table-ds" title={value}>
            {value || '—'}
          </div>
          <div className="asset-table-sub">{record.dbName || '—'}</div>
        </div>
      ),
    },
    {
      title: '源表',
      dataIndex: 'sourceTable',
      width: 150,
      render: (value: string) => (
        <span className="mono asset-table-source" title={value}>
          {value}
        </span>
      ),
    },
    {
      title: '字段数',
      dataIndex: 'columnCount',
      width: 80,
      align: 'right',
      render: (value: number) => <span className="tabular asset-table-count">{value ?? 0}</span>,
    },
    {
      title: '更新时间',
      dataIndex: 'updateTime',
      width: 165,
      render: (value: string) => <span className="tabular asset-table-time">{value || '—'}</span>,
    },
    {
      title: '操作',
      key: 'action',
      width: 250,
      fixed: 'right',
      render: (_, record) => (
        <Space size={0} onClick={(event) => event.stopPropagation()}>
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => {
              setRenameName(record.displayName);
              setRenameTarget(record);
            }}
          >
            重命名
          </Button>
          <Button
            type="link"
            size="small"
            icon={<ProfileOutlined />}
            onClick={() => setDrawerTableId(record.id)}
          >
            编辑字段
          </Button>
          <Button type="link" size="small" danger icon={<DeleteOutlined />} onClick={() => confirmDeleteTable(record)}>
            删除
          </Button>
        </Space>
      ),
    },
  ];

  const catalogEmpty = !catalogsLoading && !catalogsError && !catalogs.length;

  return (
    <div className="page-stack assets-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            数据资产
            {USE_MOCK ? <span className="chip chip--warning">演示数据</span> : null}
          </h1>
          <p className="page-desc">
            自定义资产目录，把数据源表拖进来维护展示名称与字段注释；画布执行仍使用源表名与字段名。
          </p>
        </div>
        <Space>
          <Button
            icon={<ReloadOutlined />}
            loading={catalogsLoading || tablesLoading}
            onClick={() => {
              void loadCatalogs(selectedCatalogId || undefined);
              void loadDataSources();
              invalidateAssetTree();
              if (selectedCatalogId) void loadTables(selectedCatalogId);
            }}
          >
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCatalogModal({ mode: 'create', parentId: null, name: '' })}>
            新建目录
          </Button>
        </Space>
      </div>

      <div className="assets-layout">
        <aside className="assets-catalog card">
          <div className="assets-panel-head">
            <div className="assets-panel-title">
              <ApartmentOutlined /> 资产目录
              <span className="mini-tag">{catalogs.length}</span>
            </div>
            <Tooltip title="新建目录">
              <Button
                type="text"
                size="small"
                icon={<PlusOutlined />}
                onClick={() => setCatalogModal({ mode: 'create', parentId: null, name: '' })}
              />
            </Tooltip>
          </div>
          <div className="assets-catalog-search">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索表名或中文名称"
              value={assetSearch}
              onChange={(event) => setAssetSearch(event.target.value)}
            />
          </div>
          <div className="assets-panel-body assets-catalog-body">
            {assetSearchQuery ? (
              assetTreeLoading || assetTree === null ? (
                <Skeleton active paragraph={{ rows: 5 }} title={false} />
              ) : assetTreeError ? (
                <Alert
                  type="error"
                  showIcon
                  message="资产搜索失败"
                  description={assetTreeError}
                  action={
                    <Button size="small" onClick={() => setAssetTree(null)}>
                      重试
                    </Button>
                  }
                />
              ) : assetSearchHits.length ? (
                <div className="asset-search-results">
                  <div className="asset-search-count">找到 {assetSearchHits.length} 张表</div>
                  {assetSearchHits.map((hit) => (
                    <button
                      key={hit.table.id}
                      type="button"
                      className="asset-search-hit"
                      title={`${hit.table.displayName}（源表 ${hit.table.sourceTable}）`}
                      onClick={() => focusAssetHit(hit)}
                    >
                      <TableOutlined className="asset-search-hit-icon" />
                      <span className="asset-search-hit-main">
                        <span className="asset-search-hit-name">{hit.table.displayName}</span>
                        <span className="asset-search-hit-src mono">{hit.table.sourceTable}</span>
                      </span>
                      <span className="asset-search-hit-path">{hit.path.join(' / ')}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={<span className="soft-label">未找到匹配的表</span>}
                />
              )
            ) : catalogsLoading && !catalogs.length ? (
              <Skeleton active paragraph={{ rows: 6 }} title={false} />
            ) : catalogsError ? (
              <Alert
                type="error"
                showIcon
                message="目录加载失败"
                description={catalogsError}
                action={
                  <Button size="small" onClick={() => void loadCatalogs(selectedCatalogId || undefined)}>
                    重试
                  </Button>
                }
              />
            ) : catalogEmpty ? (
              <EmptyState
                icon={<FolderOpenOutlined />}
                title="还没有资产目录"
                text="先创建一个目录，再从右侧数据源把表拖进来。"
                action={
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => setCatalogModal({ mode: 'create', parentId: null, name: '' })}>
                    新建目录
                  </Button>
                }
              />
            ) : (
              <Tree
                blockNode
                showIcon={false}
                treeData={catalogTreeData}
                expandedKeys={expandedKeys}
                selectedKeys={selectedCatalogId ? [`cat:${selectedCatalogId}`] : []}
                onExpand={setExpandedKeys}
                onSelect={(keys) => {
                  const key = String(keys[0] || '');
                  if (key.startsWith('cat:')) setSelectedCatalogId(key.slice(4));
                }}
              />
            )}
          </div>
          <div className="assets-catalog-tip">
            <FolderOutlined /> 拖表到目录即可导入
          </div>
        </aside>

        <div className="assets-main">
          <section
            className={`assets-table-panel card${tableDragOver ? ' is-drop-target' : ''}`}
            onDragOver={(event) => {
              if (!hasAssetDrag(event)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
              if (!tableDragOver) setTableDragOver(true);
            }}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node)) return;
              setTableDragOver(false);
            }}
            onDrop={onTableAreaDrop}
          >
            <div className="assets-panel-head">
              <div className="assets-panel-title">
                <TableOutlined /> {selectedCatalog?.name || '资产表'}
                <span className="mini-tag">{tables.length}</span>
                {importing ? <LoadingOutlined className="asset-importing" /> : null}
              </div>
              <Space>
                <span className="soft-label">从右侧数据源拖表到这里</span>
                <Tooltip title="刷新资产表">
                  <Button
                    type="text"
                    size="small"
                    icon={<ReloadOutlined />}
                    loading={tablesLoading}
                    disabled={!selectedCatalogId}
                    onClick={() => selectedCatalogId && void loadTables(selectedCatalogId)}
                  />
                </Tooltip>
              </Space>
            </div>
            <div className="assets-panel-body assets-table-body" ref={tableBodyRef}>
              {!selectedCatalogId && !catalogsLoading ? (
                <EmptyState
                  icon={<ApartmentOutlined />}
                  title="请选择一个资产目录"
                  text="左侧目录决定当前展示与导入的目标位置。"
                />
              ) : tablesError ? (
                <Alert
                  type="error"
                  showIcon
                  message="资产表加载失败"
                  description={tablesError}
                  action={
                    <Button size="small" onClick={() => selectedCatalogId && void loadTables(selectedCatalogId)}>
                      重试
                    </Button>
                  }
                />
              ) : (
                <Table
                  size="middle"
                  rowKey="id"
                  loading={tablesLoading}
                  columns={columns}
                  dataSource={tables}
                  pagination={false}
                  scroll={{ x: 1025, y: tableBodyHeight > 0 ? Math.max(120, tableBodyHeight - 48) : undefined }}
                  onRow={(record) => ({
                    onClick: () => setDrawerTableId(record.id),
                    style: { cursor: 'pointer' },
                  })}
                  locale={{
                    emptyText: (
                      <div className="assets-table-empty">
                        <InboxOutlined />
                        <div>该目录还没有资产表</div>
                        <div className="soft-label">从右侧数据源拖表到此区域，或拖到左侧目录</div>
                      </div>
                    ),
                  }}
                />
              )}
              {tableDragOver ? (
                <div className="assets-drop-overlay">
                  <TableOutlined />
                  <span>松开导入到「{selectedCatalog?.name || '当前目录'}」</span>
                </div>
              ) : null}
            </div>
          </section>

          {sourceCollapsed ? (
            <div className="assets-source-rail">
              <Tooltip title="展开数据源" placement="left">
                <Button type="text" size="small" icon={<MenuUnfoldOutlined />} onClick={() => setSourceCollapsed(false)} />
              </Tooltip>
              <span className="editor-rail-label">数据源</span>
            </div>
          ) : (
            <aside className="assets-source-panel card">
              <div className="assets-panel-head">
                <div className="assets-panel-title">
                  <DatabaseOutlined /> 数据源
                  <span className="mini-tag">{dataSources.length}</span>
                </div>
                <Tooltip title="收起数据源">
                  <Button type="text" size="small" icon={<MenuFoldOutlined />} onClick={() => setSourceCollapsed(true)} />
                </Tooltip>
              </div>
              <div className="assets-catalog-search">
                <Input
                  allowClear
                  size="small"
                  prefix={<SearchOutlined />}
                  placeholder="搜索表名"
                  value={sourceSearch}
                  onChange={(event) => setSourceSearch(event.target.value)}
                />
              </div>
              <div className="assets-panel-body assets-source-body">
                <DataSourceTree
                  dataSources={dataSources}
                  loading={dataSourcesLoading}
                  error={dataSourcesError}
                  onRetry={() => void loadDataSources()}
                  dragType="application/x-asset-source-table"
                  search={sourceSearch}
                />
              </div>
            </aside>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(catalogModal)}
        title={
          catalogModal?.mode === 'rename'
            ? '重命名资产目录'
            : catalogModal?.parentId
              ? '新建子目录'
              : '新建资产目录'
        }
        okText="保存"
        cancelText="取消"
        confirmLoading={catalogBusy}
        onOk={() => void submitCatalogModal()}
        onCancel={() => {
          if (!catalogBusy) setCatalogModal(null);
        }}
        destroyOnHidden
      >
        <div className="form-hint" style={{ marginBottom: 8 }}>
          目录名称在同一层级内不能重复。
        </div>
        <Input
          autoFocus
          maxLength={50}
          value={catalogModal?.name || ''}
          placeholder="例如：销售主题"
          onChange={(event) =>
            setCatalogModal((prev) => (prev ? { ...prev, name: event.target.value } : prev))
          }
          onPressEnter={() => void submitCatalogModal()}
        />
      </Modal>

      <Modal
        open={Boolean(renameTarget)}
        title="重命名资产表"
        okText="保存"
        cancelText="取消"
        confirmLoading={renameBusy}
        onOk={() => void submitRenameTable()}
        onCancel={() => {
          if (!renameBusy) setRenameTarget(null);
        }}
        destroyOnHidden
      >
        <div className="form-hint" style={{ marginBottom: 8 }}>
          只修改展示名称；画布中的 Source 节点与执行 SQL 仍使用源表
          <span className="mono"> {renameTarget?.sourceTable}</span>。
        </div>
        <Input
          autoFocus
          maxLength={80}
          value={renameName}
          placeholder="请输入展示名称"
          onChange={(event) => setRenameName(event.target.value)}
          onPressEnter={() => void submitRenameTable()}
        />
      </Modal>

      <AssetFieldDrawer
        open={Boolean(drawerTableId)}
        tableId={drawerTableId}
        onClose={() => {
          setDrawerTableId(null);
          if (selectedCatalogId) void loadTables(selectedCatalogId);
        }}
        onChanged={() => {
          if (selectedCatalogId) void loadTables(selectedCatalogId);
        }}
      />
    </div>
  );
}
