import { Button, Checkbox, Input, Select } from 'antd';
import { DeleteOutlined, PlusOutlined, TableOutlined } from '@ant-design/icons';
import type {
  FieldDef,
  NullMatchMode,
  NullStrategy,
  ReplaceNullConfig,
  ReplaceNullRule,
} from '../../../types';
import { findUpstream, isNumericType, outputFields, sourceDialectOf } from '../../../utils/dagUtils';
import { newPhysicalName, resolvePhysicalName } from '../../../utils/fieldNaming';
import { displayDorisType, typeTooltip } from '../../../utils/dorisType';
import {
  DangerLine,
  NodeCommon,
  SectionTitle,
  WarningLine,
  fieldOptions,
  type PanelProps,
} from './common';
import SqlPreview from './SqlPreview';

const STRATEGIES: Array<{ value: NullStrategy; label: string; hint: string }> = [
  { value: 'VALUE', label: '自定义值', hint: '用填写的值替换缺失' },
  { value: 'MAX', label: '最大值', hint: '上游该字段非空最大值' },
  { value: 'MIN', label: '最小值', hint: '上游该字段非空最小值' },
  { value: 'AVG', label: '平均值', hint: '输出 DOUBLE' },
  { value: 'MEDIAN', label: '中位数', hint: '输出 DOUBLE' },
  { value: 'MODE', label: '众数', hint: '并列取最小值' },
];

const GRID = '120px 82px 108px 100px 100px 44px 100px 30px';

const MATCH_OPTIONS: Array<{ value: NullMatchMode; label: string }> = [
  { value: 'NULL', label: '缺失值(NULL)' },
  { value: 'EMPTY', label: '空字符串' },
  { value: 'BOTH', label: '两者' },
];

function normalizeMatch(value: unknown): NullMatchMode {
  const mode = String(value || 'NULL').toUpperCase();
  return mode === 'EMPTY' || mode === 'BOTH' ? mode : 'NULL';
}

function normalize(cfg: Partial<ReplaceNullConfig>, nodeId: string): ReplaceNullConfig {
  return {
    alias: cfg.alias || 'a',
    rules: (cfg.rules || [])
      .map((r) => {
        const field = String(r.field || '');
        const rawOutput = String(r.output ?? '').trim();
        const rawComment = String(r.comment || '');
        const match = normalizeMatch(r.match);
        // EMPTY / BOTH 只对自定义值有意义，MAX/MIN/AVG 等统计仅在缺失值场景下有效。
        const rawStrategy = (String(r.strategy || 'VALUE').toUpperCase() as NullStrategy) || 'VALUE';
        const strategy: NullStrategy = match === 'NULL' ? rawStrategy : 'VALUE';
        const isNew = rawOutput && rawOutput.toLowerCase() !== field.toLowerCase();
        if (!isNew) {
          return { field, match, strategy, value: r.value == null ? '' : String(r.value), output: rawOutput === field ? field : '', comment: rawComment };
        }
        const resolved = resolvePhysicalName(rawOutput, `${nodeId}|repl|${field}|${rawOutput}`, 'repl');
        return {
          field,
          match,
          strategy,
          value: r.value == null ? '' : String(r.value),
          output: resolved.name,
          comment: rawComment || resolved.legacy || '',
        };
      })
      .filter((r) => r.field),
  };
}

function blankRule(field: string): ReplaceNullRule {
  return { field, match: 'NULL', strategy: 'VALUE', value: '', output: '', comment: '' };
}

export default function ReplaceNullPanel({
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
  const cfg = normalize(node.data.config as Partial<ReplaceNullConfig>, node.id);
  const upstream = findUpstream(node.id, nodes, edges);
  const upFields: FieldDef[] = upstream ? outputFields(upstream, nodes, edges) : [];
  const rules = cfg.rules;
  const dialect = sourceDialectOf(node.id, nodes, edges, dataSources);

  const patch = (p: Partial<ReplaceNullConfig>) => onConfig({ ...cfg, ...p });
  const updateRule = (index: number, p: Partial<ReplaceNullRule>) => {
    patch({ rules: rules.map((row, i) => (i === index ? { ...row, ...p } : row)) });
  };

  const fieldOf = (field: string) =>
    upFields.find((f) => f.name === field) ||
    upFields.find((f) => f.name.toLowerCase() === field.toLowerCase());

  const typeOf = (field: string) => fieldOf(field)?.type;

  const addRule = () => {
    const used = new Set(rules.map((r) => r.field.toLowerCase()));
    const next = upFields.find((f) => !used.has(f.name.toLowerCase())) || upFields[0];
    if (!next) return;
    patch({ rules: [...rules, blankRule(next.name)] });
  };

  const changeField = (index: number, field: string) => {
    const type = typeOf(field);
    const numeric = isNumericType(type);
    const row = rules[index];
    updateRule(index, { field, strategy: numeric ? row.strategy : 'VALUE' });
  };

  const changeMatch = (index: number, match: NullMatchMode) => {
    // 空字符串/两者只能配「自定义值」，统计策略仅对 NULL 生效。
    updateRule(index, match === 'NULL' ? { match } : { match, strategy: 'VALUE' });
  };

  const duplicateFields = (() => {
    const counts = new Map<string, number>();
    rules.forEach((r) => counts.set(r.field.toLowerCase(), (counts.get(r.field.toLowerCase()) || 0) + 1));
    return [...counts.entries()].filter(([, n]) => n > 1).map(([n]) => n);
  })();
  const nonNumericStrategy = rules.filter(
    (r) => r.strategy !== 'VALUE' && typeOf(r.field) && !isNumericType(typeOf(r.field)),
  );

  if (!upstream) {
    return (
      <div>
        <NodeCommon node={node} onMeta={onMeta} />
        <WarningLine>请先连接上游节点，替换缺失值需要 1 条入线。</WarningLine>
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
        <SectionTitle extra={<Button size="small" type="text" icon={<PlusOutlined />} onClick={addRule}>添加字段</Button>}>
          替换规则
        </SectionTitle>
        <div className="form-hint" style={{ marginBottom: 6 }}>
          匹配「缺失值(NULL)」只替换 NULL；「空字符串」替换 ''；「两者」同时替换两者。空字符串/两者只能使用「自定义值」，统计策略仅适用于 NULL。不勾选「新列」表示原地替换；勾选后保留原字段并在末尾追加新列，物理列名由系统生成。类型列为 Doris 归一化类型。
        </div>

        <div className="field-table" style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: 760 }}>
            <div className="field-row field-row--head" style={{ gridTemplateColumns: GRID }}>
              <span>字段</span>
              <span>类型</span>
              <span>匹配</span>
              <span>策略</span>
              <span>替换值</span>
              <span>新列</span>
              <span>输出名称</span>
              <span />
            </div>
            {rules.length === 0 ? (
              <div className="field-row" style={{ gridTemplateColumns: '1fr' }}>
                <span className="form-hint">尚未添加字段，点击右上角「添加字段」开始配置。</span>
              </div>
            ) : null}
            {rules.map((row, index) => {
              const type = typeOf(row.field);
              const field = fieldOf(row.field);
              const shownType = displayDorisType(type, dialect);
              const rawType = field?.sourceType || field?.type;
              const numeric = isNumericType(type);
              const strategies =
                numeric && row.match === 'NULL'
                  ? STRATEGIES
                  : STRATEGIES.filter((s) => s.value === 'VALUE');
              return (
                <div
                  key={`${row.field}-${index}`}
                  className="field-row"
                  style={{ gridTemplateColumns: GRID }}
                >
                  <Select
                    size="small"
                    showSearch
                    value={row.field || undefined}
                    placeholder="选择字段"
                    style={{ width: '100%' }}
                    options={fieldOptions(upFields)}
                    onChange={(v) => changeField(index, v)}
                  />
                  <span className="f-type" title={typeTooltip(rawType, shownType)}>
                    {shownType || '—'}
                  </span>
                  <Select
                    size="small"
                    value={row.match || 'NULL'}
                    style={{ width: '100%' }}
                    options={MATCH_OPTIONS}
                    onChange={(v) => changeMatch(index, v)}
                  />
                  <Select
                    size="small"
                    value={row.strategy}
                    style={{ width: '100%' }}
                    options={strategies.map((s) => ({ value: s.value, label: s.label }))}
                    onChange={(v) => updateRule(index, { strategy: v })}
                  />
                  <Input
                    size="small"
                    value={row.value}
                    placeholder={row.strategy === 'VALUE' ? (numeric ? '数字' : '文本') : '由统计值填充'}
                    disabled={row.strategy !== 'VALUE'}
                    onChange={(e) => updateRule(index, { value: e.target.value })}
                  />
                  <div style={{ textAlign: 'center' }}>
                    <Checkbox
                      checked={Boolean(row.output) && row.output.toLowerCase() !== row.field.toLowerCase()}
                      onChange={(e) => {
                        if (e.target.checked) {
                          updateRule(index, { output: newPhysicalName('repl') });
                        } else {
                          updateRule(index, { output: '' });
                        }
                      }}
                    />
                  </div>
                  <Input
                    size="small"
                    value={row.comment ?? ''}
                    placeholder={field?.comment || row.field || '原地替换'}
                    onChange={(e) => updateRule(index, { comment: e.target.value })}
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => patch({ rules: rules.filter((_, i) => i !== index) })}
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="form-hint" style={{ marginTop: 6, lineHeight: 1.7 }}>
          「匹配」决定命中缺失值(NULL)、空字符串还是两者；旧配置默认按缺失值处理。统计值由后端 CTE 预计算
          （一次扫描上游数据，聚合基准是替换前的数据），空表统计值为 NULL。AVG / MEDIAN 输出 DOUBLE；
          MAX / MIN / MODE 保持字段归一化类型。非数字字段、空字符串或两者匹配只支持「自定义值」。
        </div>

        {!rules.length ? <WarningLine>尚未配置任何替换规则。</WarningLine> : null}
        {duplicateFields.length ? (
          <DangerLine>同一字段重复配置：{duplicateFields.join('、')}，每个字段只能出现一次。</DangerLine>
        ) : null}
        {nonNumericStrategy.length ? (
          <DangerLine>
            非数字字段只能选择「自定义值」：{nonNumericStrategy.map((r) => r.field).join('、')}
          </DangerLine>
        ) : null}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button icon={<TableOutlined />} onClick={() => onPreviewData(outputFields(node, nodes, edges))}>
          预览数据
        </Button>
      </div>

      <SqlPreview node={node} nodes={nodes} edges={edges} flowId={flowId} onPreviewSql={onPreviewSql} />
    </div>
  );
}
