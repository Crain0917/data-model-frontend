import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Drawer, Input, Skeleton, Space, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DatabaseOutlined,
  ReloadOutlined,
  RollbackOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { getAssetTable, refreshAssetTable, updateAssetField } from '../../api/asset';
import type { AssetField, AssetTableDetail } from '../../api/asset';

interface Props {
  open: boolean;
  tableId: string | null;
  onClose: () => void;
  /** 字段刷新或注释变化后通知列表刷新。 */
  onChanged?: () => void;
}

function effectiveComment(field: AssetField): string {
  return field.displayComment ?? field.comment ?? field.sourceComment ?? '';
}

export default function AssetFieldDrawer({ open, tableId, onClose, onChanged }: Props) {
  const { message } = App.useApp();
  const [detail, setDetail] = useState<AssetTableDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!tableId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getAssetTable(tableId);
      setDetail(res);
      setValues({});
    } catch (e) {
      setDetail(null);
      setError((e as Error).message || '字段加载失败');
    } finally {
      setLoading(false);
    }
  }, [tableId]);

  useEffect(() => {
    if (open && tableId) void load();
    if (!open) {
      setDetail(null);
      setValues({});
      setError(null);
    }
  }, [open, tableId, load]);

  const saveField = async (field: AssetField, raw: string | null) => {
    if (saving[field.id]) return;
    const normalized = raw == null ? null : raw.trim();
    const target = normalized || null;
    const displayed = effectiveComment(field) || null;
    const custom = field.comment ?? null;
    // 输入值与当前展示值一致时不发请求；清空输入 = 恢复源注释。
    if (target === displayed || (target === null && custom === null)) {
      setValues((prev) => {
        const next = { ...prev };
        delete next[field.id];
        return next;
      });
      return;
    }
    setSaving((prev) => ({ ...prev, [field.id]: true }));
    try {
      const updated = await updateAssetField(field.id, target);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              fields: prev.fields.map((item) =>
                item.id === field.id
                  ? updated || {
                      ...item,
                      comment: target,
                      displayComment: target ?? item.sourceComment ?? null,
                    }
                  : item,
              ),
            }
          : prev,
      );
      setValues((prev) => {
        const next = { ...prev };
        delete next[field.id];
        return next;
      });
    } catch (e) {
      message.error((e as Error).message || '字段注释保存失败');
    } finally {
      setSaving((prev) => {
        const next = { ...prev };
        delete next[field.id];
        return next;
      });
    }
  };

  const restore = (field: AssetField) => void saveField(field, null);

  const refresh = async () => {
    if (!tableId || refreshing) return;
    setRefreshing(true);
    try {
      const res = await refreshAssetTable(tableId);
      setDetail(res);
      setValues({});
      message.success(`字段已刷新，共 ${res.fields.length} 个字段`);
      onChanged?.();
    } catch (e) {
      message.error((e as Error).message || '字段刷新失败');
    } finally {
      setRefreshing(false);
    }
  };

  const columns: ColumnsType<AssetField> = useMemo(
    () => [
      {
        title: '字段comment',
        key: 'comment',
        width: 280,
        render: (_, field) => {
          const customized = (field.comment ?? null) != null;
          const value = values[field.id] ?? effectiveComment(field);
          return (
            <div className="asset-field-comment">
              <Input
                size="small"
                value={value}
                maxLength={200}
                placeholder={field.sourceComment || '未设置注释'}
                onChange={(event) =>
                  setValues((prev) => ({ ...prev, [field.id]: event.target.value }))
                }
                onBlur={() => void saveField(field, values[field.id] ?? effectiveComment(field))}
                onPressEnter={(event) => (event.target as HTMLInputElement).blur()}
              />
              <div className="asset-field-source" title={field.sourceComment || '源字段无注释'}>
                源注释：{field.sourceComment || '无'}
                {customized ? <Tag className="asset-field-custom">已自定义</Tag> : null}
              </div>
            </div>
          );
        },
      },
      {
        title: '字段column',
        dataIndex: 'columnName',
        width: 190,
        render: (value: string) => (
          <span className="mono asset-field-column" title={value}>
            {value}
          </span>
        ),
      },
      {
        title: '字段类型',
        dataIndex: 'columnType',
        width: 150,
        render: (value: string, field) => (
          <Tooltip title={field.sourceType ? `源库类型：${field.sourceType}` : undefined}>
            <Tag className="asset-field-type">{value || '—'}</Tag>
          </Tooltip>
        ),
      },
      {
        title: '操作',
        key: 'action',
        width: 130,
        render: (_, field) => (
          <Tooltip title={(field.comment ?? null) == null ? '当前已使用源注释' : '清空自定义注释，恢复为源注释'}>
            <Button
              size="small"
              type="link"
              icon={<RollbackOutlined />}
              disabled={(field.comment ?? null) == null || Boolean(saving[field.id])}
              onClick={() => restore(field)}
            >
              恢复源注释
            </Button>
          </Tooltip>
        ),
      },
    ],
    // values/saving 参与渲染；saveField 为普通闭包函数，依赖各状态即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [values, saving],
  );

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={860}
      destroyOnHidden
      title={
        <div className="asset-field-drawer-title">
          <span className="asset-field-drawer-icon">
            <TableOutlined />
          </span>
          <div>
            <div className="asset-field-drawer-name">{detail?.displayName || '资产字段'}</div>
            <div className="asset-field-drawer-sub">
              {detail ? (
                <>
                  <DatabaseOutlined /> {detail.dataSourceName} · {detail.dbName ? `${detail.dbName}.` : ''}
                  <span className="mono">{detail.sourceTable}</span> · {detail.fields.length} 个字段
                </>
              ) : (
                '加载中…'
              )}
            </div>
          </div>
        </div>
      }
      extra={
        <Space>
          <Button size="small" icon={<ReloadOutlined />} loading={refreshing} onClick={() => void refresh()}>
            刷新字段
          </Button>
          <Button size="small" onClick={onClose}>
            关闭
          </Button>
        </Space>
      }
      styles={{ body: { paddingTop: 12 } }}
    >
      <div className="form-hint" style={{ marginBottom: 10 }}>
        字段comment 只影响展示名称，字段column 与执行 SQL 保持不变；清空输入或点击「恢复源注释」会恢复为源字段注释。
      </div>
      {loading ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : error ? (
        <Alert
          type="error"
          showIcon
          message="字段加载失败"
          description={error}
          action={
            <Button size="small" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      ) : (
        <Table
          size="small"
          rowKey="id"
          columns={columns}
          dataSource={detail?.fields || []}
          pagination={false}
          scroll={{ x: 760, y: 460 }}
          locale={{ emptyText: '该资产表暂无字段' }}
        />
      )}
    </Drawer>
  );
}
