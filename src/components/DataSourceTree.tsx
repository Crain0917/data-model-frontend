import { useCallback, useEffect, useMemo, useState, type Key, type ReactNode } from 'react';
import { App, Alert, Button, Empty, Skeleton, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  DatabaseOutlined,
  LoadingOutlined,
  PlusOutlined,
  ReloadOutlined,
  TableOutlined,
} from '@ant-design/icons';
import type { DataSource } from '../types';
import { listTables } from '../api/datasource';

const TYPE_LABEL: Record<string, string> = { MYSQL: 'MySQL', DORIS: 'Doris', DM8: 'DM8', ORACLE: 'Oracle' };

export type TableDragType = 'application/x-flow-table' | 'application/x-asset-source-table';

export interface TableDragPayload {
  dataSourceId: number;
  dataSourceName: string;
  dbName?: string;
  tableName: string;
}

interface Props {
  dataSources: DataSource[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** 表行拖拽时写入 dataTransfer 的 MIME 类型。 */
  dragType: TableDragType;
  /** 可选：表行右侧的快速添加按钮。 */
  onAddTable?: (dataSource: DataSource, tableName: string) => void;
  /** 数据源行是否展示「计算引擎」标签。 */
  showEngineTag?: boolean;
  className?: string;
  /** 纯前端搜索：仅按已加载的表名匹配，数据源节点只作为命中表的父级保留。 */
  search?: string;
}

function updateNodeChildren(nodes: DataNode[], key: string, children: DataNode[]): DataNode[] {
  return nodes.map((node) => {
    if (node.key === key) return { ...node, children };
    if (node.children) return { ...node, children: updateNodeChildren(node.children, key, children) };
    return node;
  });
}

export default function DataSourceTree({
  dataSources,
  loading,
  error,
  onRetry,
  dragType,
  onAddTable,
  showEngineTag = true,
  className,
  search = '',
}: Props) {
  const { message } = App.useApp();
  const [treeData, setTreeData] = useState<DataNode[]>([]);
  const [expandedKeys, setExpandedKeys] = useState<Key[]>([]);
  const [loadingKeys, setLoadingKeys] = useState<Record<string, boolean>>({});

  const toggleExpanded = useCallback((key: string) => {
    setExpandedKeys((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
  }, []);

  const makeDataSourceNode = useCallback(
    (ds: DataSource): DataNode => ({
      key: `ds:${ds.id}`,
      title: (
        <span
          className="source-tree-row source-tree-row--ds"
          title={`${ds.name} · ${TYPE_LABEL[ds.type] || ds.type} · ${ds.dbName}`}
          onClick={() => toggleExpanded(`ds:${ds.id}`)}
        >
          <DatabaseOutlined className="source-tree-icon" />
          <span className="source-tree-name">{ds.name}</span>
          {showEngineTag && ds.sameDorisCluster ? (
            <span className="source-tree-engine">计算引擎</span>
          ) : null}
          <span className="source-tree-meta">
            {(TYPE_LABEL[ds.type] || ds.type) + (ds.dbName ? ` · ${ds.dbName}` : '')}
          </span>
        </span>
      ),
    }),
    [showEngineTag, toggleExpanded],
  );

  useEffect(() => {
    setTreeData(dataSources.map(makeDataSourceNode));
    setExpandedKeys((prev) => prev.filter((key) => dataSources.some((ds) => `ds:${ds.id}` === key)));
  }, [dataSources, makeDataSourceNode]);

  const tableTitle = useCallback(
    (ds: DataSource, tableName: string) => {
      const payload: TableDragPayload = {
        dataSourceId: ds.id,
        dataSourceName: ds.name,
        dbName: ds.dbName,
        tableName,
      };
      return (
        <span
          className="source-tree-row source-tree-row--table"
          draggable
          title="拖到画布生成 Source 节点；在数据资产页可拖入目录导入"
          onDragStart={(event) => {
            event.stopPropagation();
            event.dataTransfer.setData(dragType, JSON.stringify(payload));
            event.dataTransfer.effectAllowed = 'copy';
          }}
        >
          <TableOutlined className="source-tree-icon" />
          <span className="source-tree-name mono">{tableName}</span>
          {onAddTable ? (
            <Button
              type="text"
              size="small"
              className="source-tree-add"
              icon={<PlusOutlined />}
              aria-label={`把 ${tableName} 添加到画布`}
              onClick={(event) => {
                event.stopPropagation();
                onAddTable(ds, tableName);
              }}
            />
          ) : null}
        </span>
      );
    },
    [dragType, onAddTable],
  );

  const loadData = useCallback(
    async (node: DataNode) => {
      const key = String(node.key);
      if (!key.startsWith('ds:')) return;
      if (node.children && node.children.length) return;
      const dsId = Number(key.slice(3));
      const ds = dataSources.find((item) => item.id === dsId);
      if (!ds) return;
      setLoadingKeys((prev) => ({ ...prev, [key]: true }));
      try {
        const tables = await listTables(dsId);
        setTreeData((prev) =>
          updateNodeChildren(
            prev,
            key,
            tables.map((table) => ({
              key: `tbl:${dsId}:${table.tableName}`,
              title: tableTitle(ds, table.tableName),
              isLeaf: true,
            })),
          ),
        );
      } catch (e) {
        message.error(`表列表加载失败：${(e as Error).message}`);
        setTreeData((prev) => updateNodeChildren(prev, key, []));
      } finally {
        setLoadingKeys((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [dataSources, message, tableTitle],
  );

  const reloadAll = () => {
    setTreeData(dataSources.map(makeDataSourceNode));
    setExpandedKeys([]);
    onRetry?.();
  };

  const searchQuery = search.trim().toLowerCase();

  // 只过滤本地已加载的树数据（不新增后端请求）；仅按表名匹配，数据源节点只作为父级保留。
  const visibleTree = useMemo(() => {
    if (!searchQuery) return treeData;
    return treeData.flatMap((node) => {
      const children = node.children || [];
      const matched = children.filter((child) => {
        const matchedKey = /^tbl:\d+:(.*)$/.exec(String(child.key));
        return matchedKey ? matchedKey[1].toLowerCase().includes(searchQuery) : false;
      });
      if (!matched.length) return [];
      return [{ ...node, children: matched }];
    });
  }, [treeData, searchQuery]);

  const tree = useMemo(
    () =>
      visibleTree.map((node) => ({
        ...node,
        title: (
          <span className="source-tree-node-wrap">
            {node.title as ReactNode}
            {loadingKeys[String(node.key)] ? <LoadingOutlined className="source-tree-loading" /> : null}
          </span>
        ),
      })),
    [visibleTree, loadingKeys],
  );

  const searchExpandedKeys = useMemo(
    () =>
      visibleTree
        .filter((node) => (node.children || []).length > 0)
        .map((node) => String(node.key)),
    [visibleTree],
  );

  if (loading) return <Skeleton active paragraph={{ rows: 6 }} title={false} />;
  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message="数据源加载失败"
        description={error}
        action={
          <Button size="small" onClick={onRetry}>
            重试
          </Button>
        }
      />
    );
  }
  if (!dataSources.length) {
    return (
      <div className="col-empty">
        暂无数据源
        <div style={{ marginTop: 10 }}>
          <Button size="small" onClick={() => window.open('/data-source', '_blank')}>
            去创建
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={`source-tree${className ? ` ${className}` : ''}`}>
      <div className="source-tree-toolbar">
        <span className="source-tree-hint">
          {searchQuery ? '仅按表名搜索已展开加载的表' : '展开数据源查看表，拖表到右侧或画布'}
        </span>
        <Button type="text" size="small" icon={<ReloadOutlined />} aria-label="刷新数据源树" onClick={reloadAll} />
      </div>
      <div className="source-tree-scroll">
        {searchQuery && !tree.length ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={<span className="soft-label">未找到匹配的表</span>}
          />
        ) : (
          <Tree
            blockNode
            selectable={false}
            treeData={tree}
            expandedKeys={searchQuery ? searchExpandedKeys : expandedKeys}
            onExpand={(keys) => {
              if (!searchQuery) setExpandedKeys(keys);
            }}
            loadData={loadData}
            showLine={{ showLeafIcon: false }}
          />
        )}
      </div>
    </div>
  );
}
