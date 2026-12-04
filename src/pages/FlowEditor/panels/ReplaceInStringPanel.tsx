import { Checkbox, Input, Select, Switch } from 'antd';
import { DeleteOutlined, PlusOutlined, TableOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { FieldDef, ReplaceInStringConfig, ReplaceInStringRule } from '../../../types';
import { findUpstream, isStringType, outputFields } from '../../../utils/dagUtils';
import { newPhysicalName, resolvePhysicalName } from '../../../utils/fieldNaming';
import { blockingIssues } from '../../../utils/validation';
import {
  DangerLine,
  NodeCommon,
  SectionTitle,
  WarningLine,
  fieldOptions,
  type PanelProps,
} from './common';
import SqlPreview from './SqlPreview';

/** 兼容旧的单条 search/replacement/useRegex；首次编辑后统一写 rules 数组。 */
function normalizeRules(cfg: Partial<ReplaceInStringConfig>): ReplaceInStringRule[] {
  if (Array.isArray(cfg.rules) && cfg.rules.length) {
    return cfg.rules.map((r) => ({
      search: String(r?.search ?? ''),
      replacement: String(r?.replacement ?? ''),
      useRegex: Boolean(r?.useRegex),
    }));
  }
  if (Array.isArray(cfg.rules)) {
    // 数组为空（旧数据或删光规则）时保留一条空行，避免规则表格无输入行。
    return [{ search: '', replacement: '', useRegex: false }];
  }
  if (cfg.search != null || cfg.replacement != null || cfg.useRegex != null) {
    return [
      {
        search: String(cfg.search ?? ''),
        replacement: String(cfg.replacement ?? ''),
        useRegex: Boolean(cfg.useRegex),
      },
    ];
  }
  return [{ search: '', replacement: '', useRegex: false }];
}

function normalize(cfg: Partial<ReplaceInStringConfig>, nodeId: string): ReplaceInStringConfig {
  const field = String(cfg.field ?? '').trim();
  const rawOutput = String(cfg.output ?? '');
  const rawComment = String(cfg.comment ?? '');
  const isInPlace = !rawOutput.trim() || rawOutput.toLowerCase() === field.toLowerCase();
  let output = rawOutput === field ? field : '';
  let comment = rawComment;
  if (!isInPlace) {
    const resolved = resolvePhysicalName(
      rawOutput,
      `${nodeId}|rinstr|${field}|${rawOutput}`,
      'repl',
    );
    output = resolved.name;
    comment = rawComment || resolved.legacy || '';
  }
  return {
    alias: cfg.alias || 'a',
    field,
    output,
    comment,
    rules: normalizeRules(cfg),
  };
}

export default function ReplaceInStringPanel({
  node,
  nodes,
  edges,
  flowId,
  onConfig,
  onMeta,
  onPreviewSql,
  onPreviewData,
}: PanelProps) {
  const cfg = normalize(node.data.config as Partial<ReplaceInStringConfig>, node.id);
  const upstream = findUpstream(node.id, nodes, edges);
  const upFields: FieldDef[] = upstream ? outputFields(upstream, nodes, edges) : [];
  const stringFields = upFields.filter((f) => isStringType(f.type));
  const selected = upFields.find((f) => f.name.toLowerCase() === cfg.field.toLowerCase());
  const inPlace =
    !cfg.output.trim() || cfg.output.trim().toLowerCase() === cfg.field.toLowerCase();
  const issues = blockingIssues(node, nodes, edges);

  const patch = (p: Partial<ReplaceInStringConfig>) => onConfig({ ...cfg, ...p });
  const rules = cfg.rules;
  const updateRule = (index: number, p: Partial<ReplaceInStringRule>) =>
    patch({ rules: rules.map((rule, i) => (i === index ? { ...rule, ...p } : rule)) });
  const addRule = () =>
    patch({ rules: [...rules, { search: '', replacement: '', useRegex: false }] });
  const removeRule = (index: number) =>
    patch({ rules: rules.filter((_, i) => i !== index) });

  if (!upstream) {
    return (
      <div>
        <NodeCommon node={node} onMeta={onMeta} />
        <WarningLine>请先连接上游节点，替换字符串需要 1 条入线。</WarningLine>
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
        <SectionTitle>替换规则</SectionTitle>

        <div className="form-hint" style={{ marginBottom: 4 }}>
          输入字段 <span style={{ color: 'var(--danger)' }}>*</span>
        </div>
        <Select
          size="small"
          showSearch
          value={cfg.field || undefined}
          placeholder="选择字符串字段"
          style={{ width: '100%', marginBottom: 6 }}
          options={fieldOptions(stringFields)}
          notFoundContent="上游没有字符串字段"
          onChange={(v) => patch({ field: v })}
        />
        <div className="form-hint" style={{ marginBottom: 12 }}>
          仅字符串字段可选
          {stringFields.length < upFields.length
            ? `（已隐藏 ${upFields.length - stringFields.length} 个非字符串字段，可先用「类型转换」转为 STRING）`
            : ''}
          。
        </div>

        <div className="form-hint" style={{ marginBottom: 4 }}>输出名称</div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 }}>
          <Input
            size="small"
            value={cfg.comment ?? ''}
            placeholder={selected?.comment || cfg.field || '原地替换'}
            onChange={(e) => patch({ comment: e.target.value })}
          />
          <Checkbox
            checked={!inPlace}
            onChange={(e) => {
              if (e.target.checked) {
                patch({ output: newPhysicalName('repl') });
              } else {
                patch({ output: '', comment: '' });
              }
            }}
          >
            新列
          </Checkbox>
        </div>
        <div className="form-hint" style={{ marginBottom: 12 }}>
          {inPlace
            ? '默认直接修改原列。'
            : `追加新列，原列（${cfg.field || '未选择'}）保留；物理列名由系统生成。`}
        </div>

        <div className="form-hint" style={{ marginBottom: 6 }}>
          多条规则按顺序依次作用于同一列，最终仍只输出一个字段。每条规则可独立选择是否使用正则。
        </div>
        <div className="field-table">
          <div className="field-row field-row--head" style={{ gridTemplateColumns: 'minmax(0,1fr) 16px minmax(0,1fr) 66px 28px' }}>
            <span>查找内容</span>
            <span />
            <span>替换为</span>
            <span>使用正则</span>
            <span />
          </div>
          {rules.map((rule, index) => (
            <div
              key={index}
              className="field-row"
              style={{ gridTemplateColumns: 'minmax(0,1fr) 16px minmax(0,1fr) 66px 28px' }}
            >
              <Input
                size="small"
                value={rule.search}
                placeholder={rule.useRegex ? '例如 \\d{4}-\\d{2}' : '例如 旧字符串'}
                onChange={(e) => updateRule(index, { search: e.target.value })}
              />
              <span className="form-hint" style={{ textAlign: 'center' }}>→</span>
              <Input
                size="small"
                value={rule.replacement}
                placeholder="留空表示删除"
                onChange={(e) => updateRule(index, { replacement: e.target.value })}
              />
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <Switch
                  size="small"
                  checked={rule.useRegex}
                  onChange={(v) => updateRule(index, { useRegex: v })}
                />
              </div>
              <Button
                size="small"
                type="text"
                danger
                icon={<DeleteOutlined />}
                aria-label="删除替换规则"
                onClick={() => removeRule(index)}
              />
            </div>
          ))}
        </div>
        <Button
          size="small"
          type="dashed"
          icon={<PlusOutlined />}
          block
          style={{ marginTop: 6 }}
          onClick={addRule}
        >
          添加规则
        </Button>
        <div className="form-hint" style={{ marginTop: 6, lineHeight: 1.7 }}>
          使用正则时查找内容按正则解析，保存前会校验语法；替换内容是否支持捕获组以执行 SQL 为准。
          未使用正则时按纯文本字面量匹配，特殊字符（如 . * ?）不会被当作正则。
          {selected ? ` 当前字段类型：${selected.type}。` : ''}
        </div>
      </div>

      {issues.map((issue) => (
        <DangerLine key={issue}>{issue}</DangerLine>
      ))}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <Button icon={<TableOutlined />} onClick={() => onPreviewData(outputFields(node, nodes, edges))}>
          预览数据
        </Button>
      </div>

      <SqlPreview node={node} nodes={nodes} edges={edges} flowId={flowId} onPreviewSql={onPreviewSql} />
    </div>
  );
}
