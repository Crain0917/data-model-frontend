import { useEffect, useState } from 'react';
import { App, Button, Input, Select, Spin, Tag, Tooltip } from 'antd';
import {
  CloudServerOutlined,
  DatabaseOutlined,
  HolderOutlined,
  ReloadOutlined,
  TableOutlined,
  DownOutlined,
  RightOutlined,
} from '@ant-design/icons';
import type { SourceConfig } from '../../../types';
import { listColumns, listTables } from '../../../api/datasource';
import { NodeCommon, SectionTitle, useDragSort, type PanelProps } from './common';
import { normalizeDorisType, typeTooltip } from '../../../utils/dorisType';
import { fieldLabel } from '../../../utils/fieldLabel';
import ConditionEditor from './ConditionEditor';
import SqlPreview from './SqlPreview';

export default function SourcePanel({
  node,
  nodes,
  edges,
  flowId,
  onConfig,
  onMeta,
  onPreviewSql,
  onPreviewData,
  dataSources,
}: PanelProps) {
  const { message } = App.useApp();
  const cfg = node.data.config as SourceConfig;
  const fields = cfg.fields || [];
  const selectedDataSource = dataSources.find((d) => d.id === cfg.dataSourceId);
  const dialect = selectedDataSource?.type;
  const isOracle = String(dialect || '').toUpperCase() === 'ORACLE';
  const isSameCluster = selectedDataSource?.sameDorisCluster === true;
  const [tables, setTables] = useState<Array<{ tableName: string }>>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showFields, setShowFields] = useState(false);

  useEffect(() => {
    if (!cfg.dataSourceId) {
      setTables([]);
      return;
    }
    let alive = true;
    setLoadingTables(true);
    listTables(cfg.dataSourceId)
      .then((res) => {
        if (alive) setTables(res);
      })
      .catch(() => {
        if (alive) {
          setTables([]);
          message.error('表列表加载失败');
        }
      })
      .finally(() => {
        if (alive) setLoadingTables(false);
      });
    return () => {
      alive = false;
    };
  }, [cfg.dataSourceId, message]);

  const patch = (p: Partial<SourceConfig>) => onConfig({ ...cfg, ...p });
  const drag = useDragSort(fields, (next) => patch({ fields: next }));

  const loadFields = async (dataSourceId: number, tableName: string) => {
    try {
      const fields = await listColumns(dataSourceId, tableName);
      return fields.map((f) => ({
        name: f.name,
        type: f.type,
        ...(f.sourceType ? { sourceType: f.sourceType } : {}),
        comment: f.comment || f.name,
      }));
    } catch (e) {
      message.error(`字段加载失败：${(e as Error).message}`);
      return [];
    }
  };

  const selectTable = async (tableName: string) => {
    if (!cfg.dataSourceId) return;
    const fields = await loadFields(cfg.dataSourceId, tableName);
    patch({ tableName, fields });
  };

  const refresh = async () => {
    if (!cfg.dataSourceId || !cfg.tableName) {
      message.warning('请先选择数据源与数据表');
      return;
    }
    setRefreshing(true);
    try {
      const fetched = await loadFields(cfg.dataSourceId, cfg.tableName);
      const previous = cfg.fields || [];
      const oldNames = new Set(previous.map((f) => f.name));
      const newNames = new Set(fetched.map((f) => f.name));
      const added = fetched.filter((f) => !oldNames.has(f.name)).length;
      const removed = previous.filter((f) => !newNames.has(f.name)).length;
      const typeChanged = fetched.filter((f) => {
        const old = previous.find((o) => o.name === f.name);
        // 旧流程存的是源库原始类型，按归一化后比较，避免刷新时误报类型变更。
        return old && normalizeDorisType(old.type, dialect) !== normalizeDorisType(f.type, dialect);
      }).length;
      // 保留用户拖动后的既有顺序，新字段追加到末尾，已删除字段移除。
      const fetchedByName = new Map(fetched.map((f) => [f.name, f]));
      const kept = previous
        .filter((f) => fetchedByName.has(f.name))
        .map((f) => {
          const next = fetchedByName.get(f.name)!;
          return {
            name: f.name,
            type: next.type,
            ...(next.sourceType ? { sourceType: next.sourceType } : {}),
            comment: next.comment || f.comment || f.name,
          };
        });
      const keptNames = new Set(kept.map((f) => f.name));
      const appended = fetched.filter((f) => !keptNames.has(f.name));
      patch({ fields: [...kept, ...appended] });
      if (added || removed || typeChanged) {
        message.warning(`字段有变化：新增 ${added}、删除 ${removed}、类型变更 ${typeChanged}，下游节点已标记待检查`);
      } else {
        message.success(`字段已刷新，共 ${fetched.length} 个字段`);
      }
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div>
      <NodeCommon node={node} onMeta={onMeta} />

      <div className="form-section">
        <SectionTitle>数据源</SectionTitle>
        <Select
          showSearch
          value={cfg.dataSourceId ?? undefined}
          placeholder="请选择数据源"
          style={{ width: '100%' }}
          options={dataSources.map((d) => ({
            value: d.id,
            label: `${d.name}  ·  ${d.type}`,
          }))}
          onChange={(id) => {
            const ds = dataSources.find((d) => d.id === id);
            patch({ dataSourceId: id, dataSourceName: ds?.name, dbName: ds?.dbName, tableName: '', fields: [] });
          }}
        />
      </div>

      {isSameCluster ? (
        <div className="same-cluster-tip">
          <CloudServerOutlined />
          <span>当前表已在 Doris 计算引擎中，运行时直接查询，无需重新同步</span>
        </div>
      ) : null}

      <div className="form-section">
        <SectionTitle>数据表</SectionTitle>
        <div style={{ display: 'flex', gap: 6 }}>
          <Select
            showSearch
            loading={loadingTables}
            value={cfg.tableName || undefined}
            placeholder={cfg.dataSourceId ? '请选择数据表' : '请先选择数据源'}
            disabled={!cfg.dataSourceId}
            style={{ flex: 1 }}
            options={tables.map((t) => ({ value: t.tableName, label: t.tableName }))}
            onChange={selectTable}
            notFoundContent={loadingTables ? <Spin size="small" /> : '没有表'}
          />
          <Button
            icon={<ReloadOutlined />}
            disabled={!cfg.dataSourceId}
            onClick={() => {
              if (!cfg.dataSourceId) return;
              listTables(cfg.dataSourceId).then(setTables).catch(() => message.error('刷新失败'));
            }}
          />
        </div>
      </div>

      <div className="form-section">
        <SectionTitle
          extra={
            <Button size="small" type="text" onClick={() => setShowFields((v) => !v)}>
              {showFields ? <DownOutlined /> : <RightOutlined />} {showFields ? '收起' : '查看字段'}
            </Button>
          }
        >
          字段信息
        </SectionTitle>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="chip chip--primary">
            <DatabaseOutlined /> {(cfg.fields || []).length} 个字段
          </span>
          <Button size="small" icon={<ReloadOutlined />} loading={refreshing} onClick={refresh}>
            刷新字段
          </Button>
          <Button
            size="small"
            icon={<TableOutlined />}
            disabled={!(cfg.fields || []).length}
            onClick={() => onPreviewData(cfg.fields || [])}
          >
            预览数据
          </Button>
        </div>
        {showFields ? (
          <>
            <div className="form-hint" style={{ margin: '8px 0 6px' }}>
              {isSameCluster
                ? '拖动可调整字段顺序，运行时按此顺序查询。类型为 Doris 归一化类型，鼠标悬停可查看源库原始类型。'
                : '拖动可调整字段顺序，同步按此顺序写入。类型为 Doris 归一化类型，鼠标悬停可查看源库原始类型。'}
            </div>
            <div className="field-table" style={{ maxHeight: 260, overflow: 'auto' }}>
              <div className="field-row field-row--head" style={{ gridTemplateColumns: '22px 1fr 110px' }}>
                <span />
                <span>字段</span>
                <span>Doris 类型</span>
              </div>
              {fields.map((f, index) => {
                const shownType = normalizeDorisType(f.type, dialect);
                return (
                  <div
                    key={f.name}
                    className={`field-row${drag.rowClass(index)}`}
                    style={{ gridTemplateColumns: '22px 1fr 110px' }}
                    {...drag.rowProps(index)}
                  >
                    <span
                      className="drag-handle"
                      role="button"
                      aria-label={`拖动调整字段 ${f.name} 的顺序`}
                      title="按住拖动调整顺序"
                      {...drag.handleProps(index)}
                    >
                      <HolderOutlined />
                    </span>
                    <span className="f-name" title={fieldLabel(f)}>
                      {fieldLabel(f)}
                    </span>
                    <Tooltip title={typeTooltip(f.sourceType || f.type, shownType)}>
                      <Tag style={{ margin: 0, fontSize: 10 }}>{shownType}</Tag>
                    </Tooltip>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </div>

      <div className="form-section">
        <SectionTitle>{isSameCluster ? '过滤条件（查询时下推）' : '过滤条件（导入时下推）'}</SectionTitle>
        <div className="form-hint" style={{ marginBottom: 8 }}>
          {isSameCluster
            ? '条件会下推到源库 WHERE，运行时直接查询，不先全量拉取。不配置则查询全表。'
            : '只把满足条件的行同步到 Doris；条件会下推到源库 WHERE，不先全量拉取。不配置则全量导入。'}
        </div>
        {isOracle ? (
          <div className="form-hint" style={{ marginBottom: 8 }}>
            Oracle 的 DATE/TIMESTAMP 条件会自动生成 TO_DATE/TO_TIMESTAMP 以命中索引；已输入函数则原样使用。
          </div>
        ) : null}
        <ConditionEditor
          conditions={cfg.filter?.conditions || []}
          fields={cfg.fields || []}
          alias="a"
          dialect={dialect}
          allowRegexp={false}
          emptyText={isSameCluster ? '未配置过滤条件，运行时查询全表。' : '未配置过滤条件，全量导入。'}
          onChange={(conditions) => patch({ filter: { conditions } })}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <div className="form-hint" style={{ marginBottom: 4 }}>显示名（可选）</div>
        <Input
          value={node.data.label}
          maxLength={50}
          onChange={(e) => onMeta({ label: e.target.value })}
          placeholder="默认显示表名(数据源名)"
        />
      </div>

      <SqlPreview node={node} nodes={nodes} edges={edges} flowId={flowId} onPreviewSql={onPreviewSql} />

      <div className="form-hint" style={{ marginTop: 8 }}>
        {isSameCluster
          ? '该表与平台 Doris 同集群，Source 执行时直接查询源表，不做副本同步，下游节点引用该查询结果。一张表可以在画布中生成多个 Source。'
          : 'Source 执行时由后端 Stream Load 同步到 Doris，下游节点引用该副本表。一张表可以在画布中生成多个 Source。'}
      </div>
    </div>
  );
}
