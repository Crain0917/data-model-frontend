import { useCallback, useEffect, useMemo, useState, type Key } from 'react';
import { Alert, Button, Empty, Input, Segmented, Skeleton, Tooltip, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  ApartmentOutlined,
  FolderOutlined,
  MenuFoldOutlined,
  ReloadOutlined,
  SearchOutlined,
  TableOutlined,
} from '@ant-design/icons';
import type { DataSource } from '../../types';
import { getAssetTree, type AssetTreeNode, type AssetTableSummary } from '../../api/asset';
import DataSourceTree from '../../components/DataSourceTree';

type PanelSegment = 'assets' | 'datasource';

interface Props {
  dataSources: DataSource[];
  loading: boolean;
  onRetryDataSources: () => void;
  onAddTable: (dataSource: DataSource, tableName: string) => void;
  onCollapse: () => void;
}

export interface AssetDragPayload {
  assetTableId: string;
  displayName: string;
  dataSourceId: number;
  dataSourceName: string;
  dbName?: string | null;
  tableName: string;
}

function collectCatalogKeys(nodes: AssetTreeNode[]): string[] {
  const keys: string[] = [];
  const walk = (list: AssetTreeNode[]) => {
    list.forEach((node) => {
      keys.push(`acat:${node.id}`);
      if (node.children?.length) walk(node.children);
    });
  };
  walk(nodes);
  return keys;
}

/**
 * 资产搜索：只按表的展示名 / 源表名模糊匹配；
 * 目录节点仅作为命中表的父级路径保留，目录名本身不参与匹配。
 */
function filterAssetTree(nodes: AssetTreeNode[], query: string): AssetTreeNode[] {
  const result: AssetTreeNode[] = [];
  nodes.forEach((node) => {
    const childMatches = filterAssetTree(node.children || [], query);
    const tableMatches = (node.tables || []).filter(
      (table) =>
        table.displayName.toLowerCase().includes(query) ||
        table.sourceTable.toLowerCase().includes(query),
    );
    if (childMatches.length || tableMatches.length) {
      result.push({ ...node, children: childMatches, tables: tableMatches });
    }
  });
  return result;
}

export default function SourceTreePanel({
  dataSources,
  loading,
  onRetryDataSources,
  onAddTable,
  onCollapse,
}: Props) {
  const [segment, setSegment] = useState<PanelSegment>('assets');
  const [assetTree, setAssetTree] = useState<AssetTreeNode[]>([]);
  const [assetLoading, setAssetLoading] = useState(true);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Key[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // 轻量防抖：只过滤已有树数据，不触发后端请求。
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const toggleExpanded = (key: string) => {
    setExpandedKeys((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
  };

  const loadAssets = useCallback(async () => {
    setAssetLoading(true);
    setAssetError(null);
    try {
      const tree = await getAssetTree();
      setAssetTree(tree);
      setExpandedKeys((prev) => {
        const all = collectCatalogKeys(tree);
        return prev.length ? Array.from(new Set([...prev, ...all])) : all;
      });
    } catch (e) {
      setAssetTree([]);
      setAssetError((e as Error).message || '数据资产加载失败');
    } finally {
      setAssetLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const tableNode = (table: AssetTableSummary): DataNode => {
    const payload: AssetDragPayload = {
      assetTableId: table.id,
      displayName: table.displayName,
      dataSourceId: table.dataSourceId,
      dataSourceName: table.dataSourceName,
      dbName: table.dbName ?? undefined,
      tableName: table.sourceTable,
    };
    return {
      key: `atbl:${table.id}`,
      isLeaf: true,
      title: (
        <span
          className="asset-tree-table"
          draggable
          title={`拖到画布生成 Source 节点；执行使用源表 ${table.sourceTable}`}
          onDragStart={(event) => {
            event.stopPropagation();
            event.dataTransfer.setData('application/x-asset-table', JSON.stringify(payload));
            event.dataTransfer.effectAllowed = 'copy';
          }}
        >
          <TableOutlined className="asset-tree-icon" />
          <span className="asset-tree-name">{table.displayName}</span>
          <span className="asset-tree-src mono">{table.sourceTable}</span>
        </span>
      ),
    };
  };

  const toTreeData = (nodes: AssetTreeNode[]): DataNode[] =>
    nodes.map((node) => {
      const children: DataNode[] = [
        ...toTreeData(node.children || []),
        ...(node.tables || []).map(tableNode),
      ];
      return {
        key: `acat:${node.id}`,
        isLeaf: children.length === 0,
        title: (
          <span className="asset-tree-catalog" onClick={() => toggleExpanded(`acat:${node.id}`)}>
            <FolderOutlined className="asset-tree-icon asset-tree-icon--folder" />
            <span className="asset-tree-name" title={node.name}>
              {node.name}
            </span>
            <span className="asset-tree-count">{node.tableCount}</span>
          </span>
        ),
        children,
      };
    });

  const filteredAssetTree = useMemo(() => {
    const query = searchQuery.toLowerCase();
    if (!query) return assetTree;
    return filterAssetTree(assetTree, query);
  }, [assetTree, searchQuery]);

  const assetTreeData = useMemo(
    () => toTreeData(filteredAssetTree),
    // tableNode/toTreeData 只依赖当前资产树数据。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredAssetTree],
  );

  const assetSearchExpandedKeys = useMemo(
    () => collectCatalogKeys(filteredAssetTree),
    [filteredAssetTree],
  );

  const searchingAssets = Boolean(searchQuery);

  return (
    <section className="editor-col editor-col--source-tree">
      <div className="col-head">
        <div className="col-title">
          <span>
            <ApartmentOutlined /> 数据源与资产
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Tooltip title={segment === 'assets' ? '刷新数据资产' : '刷新数据源'}>
              <Button
                type="text"
                size="small"
                icon={<ReloadOutlined />}
                loading={segment === 'assets' ? assetLoading : loading}
                onClick={() => {
                  if (segment === 'assets') void loadAssets();
                  else onRetryDataSources();
                }}
              />
            </Tooltip>
            <Tooltip title="收起侧栏">
              <Button type="text" size="small" icon={<MenuFoldOutlined />} onClick={onCollapse} />
            </Tooltip>
          </span>
        </div>
        <Segmented
          block
          size="small"
          value={segment}
          onChange={(value) => {
            setSegment(value as PanelSegment);
            setSearchInput('');
            setSearchQuery('');
          }}
          options={[
            { label: '数据资产', value: 'assets' },
            { label: '数据源', value: 'datasource' },
          ]}
        />
        <Input
          allowClear
          size="small"
          className="source-tree-search"
          prefix={<SearchOutlined />}
          placeholder={segment === 'assets' ? '搜索表名或中文名称' : '搜索表名'}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
      </div>

      <div className="source-tree-panel-body">
        {segment === 'assets' ? (
          assetLoading && !assetTree.length ? (
            <Skeleton active paragraph={{ rows: 7 }} title={false} />
          ) : assetError ? (
            <Alert
              type="error"
              showIcon
              message="数据资产加载失败"
              description={assetError}
              action={
                <Button size="small" onClick={() => void loadAssets()}>
                  重试
                </Button>
              }
            />
          ) : !assetTree.length ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <span className="soft-label">
                  还没有数据资产
                  <br />
                  先在「数据资产」页创建目录并导入表
                </span>
              }
            />
          ) : searchingAssets && !filteredAssetTree.length ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={<span className="soft-label">未找到匹配的表</span>}
            />
          ) : (
            <Tree
              blockNode
              showLine={{ showLeafIcon: false }}
              treeData={assetTreeData}
              expandedKeys={searchingAssets ? assetSearchExpandedKeys : expandedKeys}
              onExpand={(keys) => {
                if (!searchingAssets) setExpandedKeys(keys);
              }}
            />
          )
        ) : (
          <DataSourceTree
            dataSources={dataSources}
            loading={loading}
            error={null}
            onRetry={onRetryDataSources}
            dragType="application/x-flow-table"
            onAddTable={onAddTable}
            showEngineTag
            search={searchQuery}
          />
        )}
      </div>

      <div className="editor-source-foot">
        <TableOutlined /> 拖表到画布生成 Source 节点
      </div>
    </section>
  );
}
