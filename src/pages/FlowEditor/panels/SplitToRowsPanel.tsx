import { Button, Checkbox, Input, Select, Switch } from 'antd';
import { TableOutlined } from '@ant-design/icons';
import type { FieldDef, SplitFieldsToRowsConfig } from '../../../types';
import { findUpstream, outputFields } from '../../../utils/dagUtils';
import { newPhysicalName, resolvePhysicalName } from '../../../utils/fieldNaming';
import {
  DangerLine,
  NodeCommon,
  SectionTitle,
  WarningLine,
  fieldOptions,
  type PanelProps,
} from './common';
import SqlPreview from './SqlPreview';

function normalize(cfg: Partial<SplitFieldsToRowsConfig>, nodeId: string): SplitFieldsToRowsConfig {
  const field = String(cfg.field || '');
  const rawOutput = String(cfg.output || '');
  const rawComment = String(cfg.comment || '');
  const outputDiffers = Boolean(rawOutput.trim()) && rawOutput.toLowerCase() !== field.toLowerCase();
  let output = rawOutput === field ? field : '';
  if (outputDiffers) {
    output = resolvePhysicalName(
      rawOutput,
      `${nodeId}|splitrows|${field}|${rawOutput}`,
      'split',
    ).name;
  }

  const rawPos = String(cfg.positionOutput || '');
  const rawPosComment = String(cfg.positionComment || '');
  let positionOutput = rawPos;
  if (rawPos.trim() || rawPosComment.trim()) {
    positionOutput = resolvePhysicalName(rawPos, `${nodeId}|splitpos|${rawPos}`, 'pos').name;
  }

  return {
    alias: cfg.alias || 'a',
    field,
    delimiter: cfg.delimiter == null ? '' : String(cfg.delimiter),
    output,
    comment: rawComment,
    // 旧配置 output 非空且不等于字段时视为追加新列，保持向后兼容。
    appendAsNewColumn: Boolean(cfg.appendAsNewColumn) || outputDiffers,
    keepOriginal: cfg.keepOriginal !== false,
    trim: cfg.trim !== false,
    dropEmpty: Boolean(cfg.dropEmpty),
    positionOutput,
    positionComment: rawPosComment,
  };
}

export default function SplitToRowsPanel({
  node,
  nodes,
  edges,
  flowId,
  onConfig,
  onMeta,
  onPreviewSql,
  onPreviewData,
}: PanelProps) {
  const cfg = normalize(node.data.config as Partial<SplitFieldsToRowsConfig>, node.id);
  const upstream = findUpstream(node.id, nodes, edges);
  const upFields: FieldDef[] = upstream ? outputFields(upstream, nodes, edges) : [];

  const patch = (p: Partial<SplitFieldsToRowsConfig>) => onConfig({ ...cfg, ...p });
  const fieldOf = (name: string) =>
    upFields.find((f) => f.name === name) ||
    upFields.find((f) => f.name.toLowerCase() === name.toLowerCase());
  const appendAsNewColumn = cfg.appendAsNewColumn;
  const inPlace = !appendAsNewColumn;
  const sourceComment = fieldOf(cfg.field)?.comment || cfg.field;

  if (!upstream) {
    return (
      <div>
        <NodeCommon node={node} onMeta={onMeta} />
        <WarningLine>请先连接上游节点，拆分字段为多行需要 1 条入线。</WarningLine>
      </div>
    );
  }

  if (!upFields.length) {
    return (
      <div>
        <NodeCommon node={node} onMeta={onMeta} />
        <WarningLine>上游尚未提供字段，请先配置上游节点后再获取字段。</WarningLine>
      </div>
    );
  }

  return (
    <div>
      <NodeCommon node={node} onMeta={onMeta} />

      <div className="form-section">
        <SectionTitle>输入流</SectionTitle>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="form-hint">别名</span>
          <Input
            size="small"
            value={cfg.alias}
            style={{ width: 72 }}
            onChange={(e) => patch({ alias: e.target.value || 'a' })}
          />
          <span className="form-hint" style={{ marginLeft: 4 }}>
            上游：{upstream.data.label} · {upFields.length} 字段
          </span>
        </div>
      </div>

      <div className="form-section">
        <SectionTitle>拆分设置</SectionTitle>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <span className="form-hint" style={{ flex: '0 0 86px' }}>拆分字段</span>
          <Select
            size="small"
            showSearch
            value={cfg.field || undefined}
            placeholder="选择字段"
            style={{ flex: 1, minWidth: 0 }}
            options={fieldOptions(upFields)}
            onChange={(v) => patch({ field: v, ...(inPlace ? { output: '' } : {}) })}
          />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <span className="form-hint" style={{ flex: '0 0 86px' }}>分隔符</span>
          <Input
            size="small"
            value={cfg.delimiter}
            placeholder="例如 , 或 |"
            style={{ width: 180 }}
            onChange={(e) => patch({ delimiter: e.target.value })}
          />
          <span className="mini-tag">支持多字符</span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
          <span className="form-hint" style={{ flex: '0 0 86px' }}>输出名称</span>
          <Input
            size="small"
            value={cfg.comment ?? ''}
            placeholder={sourceComment ? `例如 ${sourceComment}` : '例如 tag（留空自动命名）'}
            style={{ width: 180 }}
            onChange={(e) => patch({ comment: e.target.value })}
          />
          <Checkbox
            checked={appendAsNewColumn}
            onChange={(e) => {
              if (e.target.checked) {
                patch({ appendAsNewColumn: true, output: '', keepOriginal: true });
              } else {
                patch({ appendAsNewColumn: false, output: '' });
              }
            }}
          >
            追加为新列
          </Checkbox>
          {inPlace ? <span className="mini-tag">原地炸裂</span> : <span className="mini-tag">新列</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
          <span className="form-hint" style={{ flex: '0 0 86px' }}>序号名称</span>
          <Input
            size="small"
            value={cfg.positionComment ?? ''}
            placeholder="例如 序号（留空自动命名）"
            style={{ width: 180 }}
            disabled={!cfg.positionOutput}
            onChange={(e) => patch({ positionComment: e.target.value })}
          />
          <Checkbox
            checked={Boolean(cfg.positionOutput)}
            onChange={(e) => {
              if (e.target.checked) {
                patch({
                  positionOutput: newPhysicalName('pos'),
                  positionComment: '',
                });
              } else {
                patch({ positionOutput: '', positionComment: '' });
              }
            }}
          >
            输出序号列
          </Checkbox>
          <span className="mini-tag">BIGINT</span>
        </div>

        <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
          <span
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, opacity: inPlace ? 0.55 : 1 }}
            title={inPlace ? '原地炸裂时列名不变，无需保留原字段' : undefined}
          >
            <Switch
              size="small"
              checked={cfg.keepOriginal}
              disabled={inPlace}
              onChange={(v) => patch({ keepOriginal: v })}
            />
            保留原字段
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <Switch size="small" checked={cfg.trim} onChange={(v) => patch({ trim: v })} />
            每段去空格
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <Switch size="small" checked={cfg.dropEmpty} onChange={(v) => patch({ dropEmpty: v })} />
            过滤空段
          </span>
        </div>

        <div className="form-hint" style={{ marginTop: 8, lineHeight: 1.7 }}>
          纵向炸裂，行数变多：一行 3 段会变成 3 行，其余列值复制。默认原地炸裂（列名不变）；
          勾选「追加为新列」时保留原字段并在末尾追加新列，物理列名由系统生成。源字段为 NULL 或空串时默认保留一行、拆分值为 NULL；
          开启「过滤空段」后该行不产生输出。
        </div>
      </div>

      {!cfg.field ? <WarningLine>未选择拆分字段。</WarningLine> : null}
      {!cfg.delimiter ? <WarningLine>分隔符不能为空。</WarningLine> : null}
      {cfg.positionOutput.trim() &&
      cfg.positionOutput.trim().toLowerCase() === cfg.output.trim().toLowerCase() ? (
        <DangerLine>序号列不能与输出列同名。</DangerLine>
      ) : null}
      {cfg.positionOutput.trim() &&
      upFields.some((f) => f.name.toLowerCase() === cfg.positionOutput.trim().toLowerCase()) ? (
        <DangerLine>序号列与上游已有列重名。</DangerLine>
      ) : null}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button icon={<TableOutlined />} onClick={() => onPreviewData(outputFields(node, nodes, edges))}>
          预览数据
        </Button>
      </div>

      <SqlPreview node={node} nodes={nodes} edges={edges} flowId={flowId} onPreviewSql={onPreviewSql} />
    </div>
  );
}
