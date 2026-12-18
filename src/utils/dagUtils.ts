import type {
  CalculatorConfig,
  CalculatorRow,
  ColumnsToRowsConfig,
  ConditionRow,
  ConvertConfig,
  ConvertField,
  DataSource,
  FieldDef,
  FilterConfig,
  FlowEdge,
  FlowNode,
  FlowNodeKind,
  FormulaConfig,
  FormulaRow,
  GroupByConfig,
  JoinConfig,
  LlmConfig,
  ReplaceInStringConfig,
  ReplaceNullConfig,
  ReplaceNullRule,
  RowsToColumnsConfig,
  SortRowsConfig,
  SplitFieldsConfig,
  SplitFieldsToRowsConfig,
  UniqueRowsConfig,
  UnionConfig,
  ValueMapperConfig,
} from '../types';
import { DEFAULT_NODE_NAME, NODE_META, nodeAccent, nodeCategory } from './nodeMeta';
import { defaultComment, resolvePhysicalName } from './fieldNaming';

/** 需求-2026-11-26 §5.7 默认 Prompt，LLM 面板「恢复默认模板」共用。 */
export const DEFAULT_LLM_PROMPT = [
  '任务：将下面的订单状态文本标准化为指定枚举值。',
  '可选枚举值：${enum_list}',
  '规则：',
  '1. 只能返回枚举列表中的一个值，禁止解释、禁止多余文字、禁止换行。',
  '2. 无法判断、内容为空时，返回「${fallback}」。',
  '3. 不要自行创造新的枚举值。',
  '',
  '待处理数据（JSON 数组，每项含 id 与字段）：',
  '${input_text}',
  '',
  '请只输出 JSON 数组，格式为 [{"id":"记录id","value":"枚举值"}]，禁止代码块标记与解释。',
].join('\n');

export function newNodeId(kind: FlowNodeKind): string {
  return `node_${kind}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function defaultConfig(kind: FlowNodeKind): Record<string, unknown> {
  switch (kind) {
    case 'source':
      return { dataSourceId: null, tableName: '', fields: [], filter: { conditions: [] } };
    case 'filter':
      return {
        alias: 'a',
        keepAll: false,
        distinct: false,
        limit: null,
        offset: null,
        select: [],
        conditions: [],
      };
    case 'convert':
      return { alias: 'a', passthrough: true, conversions: [] };
    case 'calculator':
      return { alias: 'a', calculations: [] };
    case 'formula':
      return { alias: 'a', formulas: [] };
    case 'replaceNull':
      return { alias: 'a', rules: [] };
    case 'sortRows':
      return {
        alias: 'a',
        sequenceEnabled: false,
        sequenceOutput: '',
        simpleEnabled: false,
        keys: [],
        groupEnabled: false,
        partitionBy: [],
        groupOrderBy: [],
        groupFunction: 'ROW_NUMBER',
        groupOutput: '',
      };
    case 'splitFields':
      return {
        alias: 'a',
        field: '',
        delimiter: '',
        keepOriginal: true,
        trim: true,
        emptyAsNull: false,
        parts: [],
      };
    case 'splitFieldsToRows':
      return {
        alias: 'a',
        field: '',
        delimiter: '',
        output: '',
        appendAsNewColumn: false,
        keepOriginal: true,
        trim: true,
        dropEmpty: false,
        positionOutput: '',
      };
    case 'valueMapper':
      return { alias: 'a', rules: [] };
    case 'uniqueRows':
      return {
        alias: 'a',
        mode: 'SIMPLE',
        keyFields: [],
        ignoreCase: false,
        orderBy: [],
        duplicateOutput: 'DISCARD',
        duplicateTarget: {
          dataSourceId: null,
          tableName: '',
          writeMode: 'APPEND',
          autoCreate: true,
        },
      };
    case 'columnsToRows':
      return {
        alias: 'a',
        keepFields: [],
        valueFields: [],
        nameOutput: 'field_name',
        valueOutput: 'field_value',
        valueType: 'STRING',
        skipNull: false,
      };
    case 'rowsToColumns':
      return {
        alias: 'a',
        groupFields: [],
        pivotField: '',
        valueField: '',
        aggregate: 'SUM',
        pivotValues: [],
      };
    case 'replaceInString':
      return {
        alias: 'a',
        field: '',
        output: '',
        rules: [{ search: '', replacement: '', useRegex: false }],
      };
    case 'llm':
      return {
        alias: 'a',
        inputFields: [],
        inputVariables: [],
        outputField: '',
        enumValues: [],
        batchRows: 20,
        endpoint: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        promptTemplate: DEFAULT_LLM_PROMPT,
        unknownValue: '未知',
        timeoutSeconds: 60,
        maxRetries: 2,
      };
    case 'groupBy':
      return {
        alias: 'a',
        globalAgg: false,
        groups: [],
        aggregates: [],
        having: [],
        limit: null,
        offset: null,
      };
    case 'join':
      return {
        aliasLeft: 'a',
        aliasRight: 'b',
        joinType: 'INNER',
        keys: [],
        extraOn: '',
        autoPrefix: true,
        projection: [],
      };
    case 'union':
      return { unionAll: true, alignBy: 'NAME', targets: [] };
    case 'sink':
      return {
        targetType: 'DORIS',
        dataSourceId: null,
        tableName: '',
        writeMode: 'APPEND',
        batchSize: 10000,
        autoCreateTable: true,
        watermarkColumn: null,
        fieldMapping: [],
        tableModel: null,
        keyColumns: [],
      };
    default:
      return {};
  }
}

export function createNode(
  kind: FlowNodeKind,
  position: { x: number; y: number },
  config?: Record<string, unknown>,
  label?: string,
): FlowNode {
  return {
    id: newNodeId(kind),
    type: kind,
    position,
    data: {
      label: label || DEFAULT_NODE_NAME[kind],
      kind,
      // 新节点写入类别色（Source 沿用蓝色浅底）；渲染仍按 kind 推导，不依赖此字段。
      color: nodeCategory(kind) === 'source' ? NODE_META.source.color : nodeAccent(kind),
      config: config || defaultConfig(kind),
    },
  } as unknown as FlowNode;
}

export function incomingEdges(nodeId: string, edges: FlowEdge[]): FlowEdge[] {
  return edges
    .filter((e) => e.target === nodeId)
    .sort((a, b) => (a.targetHandle || 'in-0').localeCompare(b.targetHandle || 'in-0'));
}

export function findUpstream(nodeId: string, nodes: FlowNode[], edges: FlowEdge[]): FlowNode | undefined {
  const edge = incomingEdges(nodeId, edges)[0];
  if (!edge) return undefined;
  return nodes.find((n) => n.id === edge.source);
}

/** 沿 edges（source → target）收集所有下游后代 id；结果不含传入的根节点。 */
export function descendantsOf(rootIds: Iterable<string>, edges: FlowEdge[]): Set<string> {
  const children = new Map<string, string[]>();
  edges.forEach((edge) => {
    const list = children.get(edge.source);
    if (list) list.push(edge.target);
    else children.set(edge.source, [edge.target]);
  });
  const result = new Set<string>();
  const queue = [...rootIds];
  while (queue.length) {
    const id = queue.shift() as string;
    (children.get(id) || []).forEach((child) => {
      if (result.has(child)) return;
      result.add(child);
      queue.push(child);
    });
  }
  return result;
}

/** 沿单输入链路向上找 Source 的数据源方言；多输入节点（join/union）不猜测。 */
export function sourceDialectOf(
  nodeId: string,
  nodes: FlowNode[],
  edges: FlowEdge[],
  dataSources: DataSource[],
): string | undefined {
  let current = findUpstream(nodeId, nodes, edges);
  for (let depth = 0; current && depth < 12; depth += 1) {
    const kind = current.data.kind;
    if (kind === 'source') {
      const dataSourceId = (current.data.config as { dataSourceId?: number | null }).dataSourceId;
      return dataSources.find((d) => d.id === dataSourceId)?.type;
    }
    if (kind === 'join' || kind === 'union') return undefined;
    current = findUpstream(current.id, nodes, edges);
  }
  return undefined;
}

/** 与后端 convertOutputType 保持一致，供面板与下游节点展示字段类型。 */
function convertOutputType(row: ConvertField | undefined, fallback: string): string {
  const type = row?.targetType ? String(row.targetType).toUpperCase() : '';
  switch (type) {
    case 'STRING':
      return `VARCHAR(${row?.length && row.length > 0 ? row.length : 255})`;
    case 'DECIMAL': {
      const p = row?.length && row.length > 0 ? row.length : 18;
      const s = row?.precision != null && row.precision >= 0 ? row.precision : 0;
      return `DECIMAL(${p},${s})`;
    }
    case 'INT':
    case 'BIGINT':
    case 'DOUBLE':
    case 'DATE':
    case 'DATETIME':
    case 'BOOLEAN':
      return type;
    default:
      return fallback;
  }
}

function decimalType(length?: number | null, precision?: number | null): string {
  const p = length && length > 0 ? length : 18;
  const s = precision != null && precision >= 0 ? precision : 2;
  return `DECIMAL(${p},${s})`;
}

function calcOutputType(row: CalculatorRow): string {
  const type = String(row.returnType || 'DOUBLE').toUpperCase();
  switch (type) {
    case 'DECIMAL':
      return decimalType(row.length, row.precision);
    case 'STRING':
      return `VARCHAR(${row.length && row.length > 0 ? row.length : 255})`;
    default:
      return type;
  }
}

function formulaOutputType(row: FormulaRow): string {
  const type = String(row.returnType || 'DOUBLE').toUpperCase();
  switch (type) {
    case 'STRING':
      return `VARCHAR(${row.length && row.length > 0 ? row.length : 255})`;
    case 'DECIMAL':
      return decimalType(row.length, row.precision);
    default:
      return type;
  }
}

const NUMERIC_TYPE_RE =
  /^(TINYINT|SMALLINT|INT|INTEGER|BIGINT|LARGEINT|FLOAT|DOUBLE|DECIMAL|NUMERIC|NUMBER|REAL)/i;

/** 与后端数字类型判断覆盖范围一致（INT/BIGINT/LARGEINT/SMALLINT/TINYINT/DOUBLE/FLOAT/DECIMAL 等）。 */
export function isNumericType(type?: string | null): boolean {
  if (!type) return false;
  return NUMERIC_TYPE_RE.test(String(type).trim());
}

/** 与后端 isStringType 保持一致（CHAR/VARCHAR/STRING/TEXT）。 */
export function isStringType(type?: string | null): boolean {
  return /^(CHAR|VARCHAR|STRING|TEXT)/i.test(String(type || '').trim());
}

function ruleReplacesInPlace(rule: { field: string; output: string }): boolean {
  const out = String(rule.output || '').trim();
  return !out || out === String(rule.field || '').trim();
}

function replaceNullOutputType(rule: ReplaceNullRule, sourceType: string): string {
  const strategy = String(rule.strategy || 'VALUE').toUpperCase();
  return strategy === 'AVG' || strategy === 'MEDIAN' ? 'DOUBLE' : sourceType;
}

/** 所有算子输出的字段都必须带 comment，保证下游统一展示 comment(name)。 */
function withComment(field: FieldDef): FieldDef {
  const comment = (field.comment || '').trim() || field.name;
  return field.comment === comment ? field : { ...field, comment };
}

function computedField(
  rawName: string,
  type: string,
  comment: unknown,
  seed: string,
  prefix: string,
): FieldDef {
  const resolved = resolvePhysicalName(rawName, seed, prefix);
  return {
    name: resolved.name,
    type,
    comment: defaultComment(comment, resolved.legacy || rawName, resolved.name),
  };
}

function renamedComment(name: string, sourceName: string, upstreamComment: unknown): string {
  return name === sourceName
    ? String(upstreamComment || '').trim() || sourceName
    : name;
}

export function outputFields(node: FlowNode, nodes: FlowNode[], edges: FlowEdge[], depth = 0): FieldDef[] {
  if (depth > 12) return [];
  const cfg = node.data.config as Record<string, any>;
  switch (node.data.kind) {
    case 'source':
      return ((cfg.fields || []) as FieldDef[]).map(withComment);
    case 'filter': {
      const f = cfg as FilterConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      if (f.keepAll) {
        return upFields.map((field) => {
          const row = (f.select || []).find((s) => s.field === field.name);
          const name = row?.alias || field.name;
          return {
            name,
            type: field.type,
            ...(field.sourceType ? { sourceType: field.sourceType } : {}),
            comment: defaultComment(row?.comment, null, renamedComment(name, field.name, field.comment)),
          };
        });
      }
      return (f.select || [])
        .filter((s) => s.keep)
        .map((s) => {
          const up = upFields.find((u) => u.name === s.field);
          const name = s.alias || s.field;
          return {
            name,
            type: s.type || up?.type || 'VARCHAR',
            ...(up?.sourceType ? { sourceType: up.sourceType } : {}),
            comment: defaultComment(s.comment, null, renamedComment(name, s.field, up?.comment)),
          };
        });
    }
    case 'convert': {
      const c = cfg as ConvertConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const conversions = (c.conversions || []).filter((row) => row.field);
      const match = (name: string): ConvertField | undefined =>
        conversions.find((row) => row.field === name) ||
        conversions.find((row) => row.field.toLowerCase() === name.toLowerCase());
      return upFields
        .map((field): FieldDef | null => {
          const row = match(field.name);
          if (row?.remove) return null;
          const name = row?.output || field.name;
          return {
            name,
            type: convertOutputType(row, field.type),
            comment: defaultComment(row?.comment, null, renamedComment(name, field.name, field.comment)),
          };
        })
        .filter((f): f is FieldDef => Boolean(f));
    }
    case 'calculator': {
      const c = cfg as CalculatorConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const added = (c.calculations || [])
        .filter((row) => String(row.output || '').trim())
        .map((row, index) =>
          computedField(
            row.output,
            calcOutputType(row),
            row.comment,
            `${node.id}|calc|${index}|${row.operation}|${row.fieldA}|${row.fieldB}|${row.fieldC || ''}`,
            'calc',
          ),
        );
      return [...upFields.map(withComment), ...added];
    }
    case 'formula': {
      const f = cfg as FormulaConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const added = (f.formulas || [])
        .filter((row) => String(row.output || '').trim())
        .map((row, index) =>
          computedField(
            row.output,
            formulaOutputType(row),
            row.comment,
            `${node.id}|formula|${index}|${row.expression}`,
            'calc',
          ),
        );
      return [...upFields.map(withComment), ...added];
    }
    case 'replaceNull': {
      const r = cfg as ReplaceNullConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const rules = (r.rules || []).filter((row) => String(row.field || '').trim());
      const findRule = (name: string): ReplaceNullRule | undefined =>
        rules.find((row) => row.field === name) ||
        rules.find((row) => row.field.toLowerCase() === name.toLowerCase());
      const inPlace = upFields.map((field) => {
        const rule = findRule(field.name);
        if (!rule || !ruleReplacesInPlace(rule)) return withComment(field);
        return {
          name: field.name,
          type: replaceNullOutputType(rule, field.type),
          comment: defaultComment(rule.comment, null, field.comment || field.name),
        };
      });
      const added = rules
        .filter((rule) => !ruleReplacesInPlace(rule))
        .map((rule, index) => {
          const src = upFields.find((f) => f.name === rule.field);
          return computedField(
            rule.output,
            replaceNullOutputType(rule, src?.type || 'STRING'),
            rule.comment,
            `${node.id}|null|${index}|${rule.field}|${rule.output}`,
            'calc',
          );
        });
      return [...inPlace, ...added];
    }
    case 'sortRows': {
      const s = cfg as SortRowsConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const result = upFields.map(withComment);
      const simpleKeys = (s.keys || []).filter((key) => String(key.field || '').trim());
      const hasFinalOrder = (s.simpleEnabled && simpleKeys.length > 0) || s.groupEnabled;
      if (s.sequenceEnabled && hasFinalOrder && String(s.sequenceOutput || '').trim()) {
        result.push(
          computedField(
            s.sequenceOutput,
            'BIGINT',
            s.sequenceComment,
            `${node.id}|seq|${s.sequenceOutput}`,
            'seq',
          ),
        );
      }
      if (s.groupEnabled && String(s.groupOutput || '').trim()) {
        result.push(
          computedField(s.groupOutput, 'BIGINT', s.groupComment, `${node.id}|rank|${s.groupOutput}`, 'rn'),
        );
      }
      return result;
    }
    case 'splitFields': {
      const s = cfg as SplitFieldsConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const base = (s.keepOriginal === false
        ? upFields.filter((f) => f.name.toLowerCase() !== String(s.field || '').toLowerCase())
        : upFields
      ).map(withComment);
      const added = (s.parts || [])
        .filter((p) => String(p.output || '').trim())
        .map((p, index) =>
          computedField(
            p.output,
            'STRING',
            p.comment,
            `${node.id}|split|${index}|${p.index}|${p.output}`,
            'split',
          ),
        );
      return [...base, ...added];
    }
    case 'splitFieldsToRows': {
      const s = cfg as SplitFieldsToRowsConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const field = String(s.field || '').trim();
      const out = String(s.output || '').trim();
      const appendAsNewColumn =
        Boolean(s.appendAsNewColumn) ||
        (Boolean(out) && out.toLowerCase() !== field.toLowerCase());
      let result: FieldDef[];
      if (!appendAsNewColumn) {
        result = upFields.map((f) =>
          f.name.toLowerCase() === field.toLowerCase()
            ? {
                name: f.name,
                type: 'STRING',
                comment: defaultComment(s.comment, null, f.comment || f.name),
              }
            : withComment(f),
        );
      } else {
        const base = (s.keepOriginal === false
          ? upFields.filter((f) => f.name.toLowerCase() !== field.toLowerCase())
          : upFields
        ).map(withComment);
        result = out && out.toLowerCase() !== field.toLowerCase()
          ? [
              ...base,
              computedField(
                out,
                'STRING',
                s.comment,
                `${node.id}|splitrows|${field}|${out}`,
                'split',
              ),
            ]
          : base;
      }
      const position = String(s.positionOutput || '').trim();
      if (position) {
        result = [
          ...result,
          computedField(
            position,
            'BIGINT',
            s.positionComment,
            `${node.id}|splitpos|${position}`,
            'pos',
          ),
        ];
      }
      return result;
    }
    case 'valueMapper': {
      const v = cfg as ValueMapperConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const rules = (v.rules || []).filter((row) => String(row.field || '').trim());
      const findRule = (name: string) =>
        rules.find((row) => row.field === name) ||
        rules.find((row) => row.field.toLowerCase() === name.toLowerCase());
      const inPlace = upFields.map((field) => {
        const rule = findRule(field.name);
        if (!rule || !ruleReplacesInPlace(rule)) return withComment(field);
        return {
          name: field.name,
          type: field.type,
          comment: defaultComment(rule.comment, null, field.comment || field.name),
        };
      });
      const added = rules
        .filter((rule) => !ruleReplacesInPlace(rule))
        .map((rule, index) => {
          const src = upFields.find(
            (f) => f.name === rule.field || f.name.toLowerCase() === rule.field.toLowerCase(),
          );
          return computedField(
            rule.output,
            src?.type || 'STRING',
            rule.comment,
            `${node.id}|map|${index}|${rule.field}|${rule.output}`,
            'calc',
          );
        });
      return [...inPlace, ...added];
    }
    case 'uniqueRows': {
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      return upFields
        .filter((f) => f.name.toLowerCase() !== '__dm_rowid')
        .map(withComment);
    }
    case 'columnsToRows': {
      const c = cfg as ColumnsToRowsConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const keep = upFields
        .filter((f) =>
          (c.keepFields || []).some((k) => String(k).toLowerCase() === f.name.toLowerCase()),
        )
        .map(withComment);
      const rawType = String(c.valueType || 'STRING').toUpperCase();
      const valueType = rawType === 'DOUBLE' || rawType === 'BIGINT' ? rawType : 'STRING';
      // 不清空自动回填：名称为空时表示尚待用户填写（校验会阻断保存/预览）。
      const nameOut = String(c.nameOutput ?? '').trim();
      const valueOut = String(c.valueOutput ?? '').trim();
      const cols: FieldDef[] = [...keep];
      if (nameOut) {
        cols.push(
          computedField(
            nameOut,
            'STRING',
            c.nameComment,
            `${node.id}|c2r|name|${nameOut}`,
            'c2r',
          ),
        );
      }
      if (valueOut) {
        cols.push(
          computedField(
            valueOut,
            valueType,
            c.valueComment,
            `${node.id}|c2r|value|${valueOut}`,
            'c2r',
          ),
        );
      }
      return cols;
    }
    case 'replaceInString': {
      const r = cfg as ReplaceInStringConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const out = String(r.output || '').trim();
      const field = String(r.field || '').trim();
      const inPlace = !out || out.toLowerCase() === field.toLowerCase();
      if (inPlace) {
        return upFields.map((f) =>
          f.name.toLowerCase() === field.toLowerCase()
            ? {
                name: f.name,
                type: 'STRING',
                comment: defaultComment(r.comment, null, f.comment || f.name),
              }
            : withComment(f),
        );
      }
      return [
        ...upFields.map(withComment),
        computedField(out, 'STRING', r.comment, `${node.id}|repl|${field}|${out}`, 'calc'),
      ];
    }
    case 'llm': {
      const l = cfg as LlmConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const out = String(l.outputField || '').trim();
      return out
        ? [
            ...upFields.map(withComment),
            computedField(out, 'STRING', l.outputComment, `${node.id}|llm|${out}`, 'calc'),
          ]
        : upFields.map(withComment);
    }
    case 'rowsToColumns': {
      const r = cfg as RowsToColumnsConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      const groups = (r.groupFields || [])
        .map((g) => upFields.find((f) => f.name.toLowerCase() === String(g).toLowerCase()))
        .filter((f): f is FieldDef => Boolean(f))
        .map(withComment);
      const sourceType =
        upFields.find(
          (f) => r.valueField && f.name.toLowerCase() === String(r.valueField).toLowerCase(),
        )?.type || 'STRING';
      const aggregate = String(r.aggregate || 'SUM').toUpperCase();
      const pivotType =
        aggregate === 'COUNT'
          ? 'BIGINT'
          : aggregate === 'AVG'
            ? 'DOUBLE'
            : aggregate === 'SUM'
              ? isNumericType(sourceType) ? sourceType : 'DOUBLE'
              : sourceType;
      const pivots = (r.pivotValues || [])
        .filter((p) => String(p.output || '').trim())
        .map((p, index) =>
          computedField(
            p.output,
            pivotType,
            p.comment,
            `${node.id}|pivot|${index}|${p.value}|${p.output}`,
            'pivot',
          ),
        );
      return [...groups, ...pivots];
    }
    case 'groupBy': {
      const g = cfg as GroupByConfig;
      const upstream = findUpstream(node.id, nodes, edges);
      const upFields = upstream ? outputFields(upstream, nodes, edges, depth + 1) : [];
      return [
        ...(g.groups || []).map((x, index) => {
          const raw = x.alias || x.field;
          const resolved = resolvePhysicalName(raw, `${node.id}|group|${index}|${x.field}`, 'grp');
          const src = upFields.find(
            (field) => field.name === x.field || field.name.toLowerCase() === String(x.field).toLowerCase(),
          );
          return {
            name: resolved.name,
            type: x.type || 'VARCHAR',
            comment: defaultComment(
              x.comment,
              resolved.legacy || (raw !== x.field ? raw : null),
              renamedComment(resolved.name, x.field, src?.comment),
            ),
          };
        }),
        ...(g.aggregates || []).map((x, index) => {
          const raw = x.alias || `${x.func.toLowerCase()}_${x.field}`;
          return computedField(
            raw,
            x.type || 'DOUBLE',
            x.comment,
            `${node.id}|agg|${index}|${x.field}|${x.func}|${raw}`,
            'agg',
          );
        }),
      ];
    }
    case 'join': {
      const j = cfg as JoinConfig;
      const ins = incomingEdges(node.id, edges);
      const leftUp = ins[0] ? nodes.find((n) => n.id === ins[0].source) : undefined;
      const rightUp = ins[1] ? nodes.find((n) => n.id === ins[1].source) : undefined;
      const leftFields = leftUp ? outputFields(leftUp, nodes, edges, depth + 1) : [];
      const rightFields = rightUp ? outputFields(rightUp, nodes, edges, depth + 1) : [];
      return (j.projection || [])
        .filter((p) => p.keep)
        .map((p, index) => {
          const pool = p.side === 'b' ? rightFields : leftFields;
          const src =
            pool.find((field) => field.name === p.field) ||
            pool.find((field) => field.name.toLowerCase() === p.field.toLowerCase());
          const raw = p.alias || p.field;
          const resolved = resolvePhysicalName(
            raw,
            `${node.id}|join|${index}|${p.side}|${p.field}`,
            'j',
          );
          const autoPrefixed = p.side === 'b' && raw === `b_${p.field}`;
          return {
            name: resolved.name,
            type: p.type || 'VARCHAR',
            comment: defaultComment(
              p.comment,
              autoPrefixed ? null : resolved.legacy || (raw !== p.field ? raw : null),
              renamedComment(resolved.name, p.field, src?.comment),
            ),
          };
        });
    }
    case 'union': {
      const u = cfg as UnionConfig;
      const ins = incomingEdges(node.id, edges);
      const pools = ins.map((edge) => {
        const up = nodes.find((n) => n.id === edge.source);
        return up ? outputFields(up, nodes, edges, depth + 1) : [];
      });
      return (u.targets || []).map((t, index) => {
        const src = pools.map((pool) => pool.find((field) => field.name === t.name)).find(Boolean);
        const resolved = resolvePhysicalName(t.name, `${node.id}|union|${index}|${t.name}`, 'union');
        return {
          name: resolved.name,
          type: t.type || 'VARCHAR',
          comment: defaultComment(
            t.comment,
            resolved.legacy,
            src?.comment || t.name || resolved.name,
          ),
        };
      });
    }
    default:
      return [];
  }
}

export function upstreamFieldsForHandle(
  nodeId: string,
  handle: string,
  nodes: FlowNode[],
  edges: FlowEdge[],
): FieldDef[] {
  const edge = edges.find((e) => e.target === nodeId && (e.targetHandle || 'in-0') === handle);
  if (!edge) return [];
  const up = nodes.find((n) => n.id === edge.source);
  return up ? outputFields(up, nodes, edges) : [];
}

const ARITH_OPS: Record<string, string> = {
  EQ: '=',
  NE: '<>',
  GT: '>',
  GTE: '>=',
  LT: '<',
  LTE: '<=',
  LIKE: 'LIKE',
  NOT_LIKE: 'NOT LIKE',
  IS_NULL: 'IS NULL',
  IS_NOT_NULL: 'IS NOT NULL',
  IN: 'IN',
  NOT_IN: 'NOT IN',
  BETWEEN: 'BETWEEN',
  NOT_BETWEEN: 'NOT BETWEEN',
  REGEXP: 'REGEXP',
  STARTS_WITH: 'LIKE',
  ENDS_WITH: 'LIKE',
  CONTAINS: 'LIKE',
};

export const OPERATOR_OPTIONS = [
  { value: 'EQ', label: '=  等于' },
  { value: 'NE', label: '<> 不等于' },
  { value: 'GT', label: '>  大于' },
  { value: 'GTE', label: '>= 大于等于' },
  { value: 'LT', label: '<  小于' },
  { value: 'LTE', label: '<= 小于等于' },
  { value: 'LIKE', label: 'LIKE' },
  { value: 'NOT_LIKE', label: 'NOT LIKE' },
  { value: 'IN', label: 'IN' },
  { value: 'NOT_IN', label: 'NOT IN' },
  { value: 'BETWEEN', label: 'BETWEEN' },
  { value: 'NOT_BETWEEN', label: 'NOT BETWEEN' },
  { value: 'IS_NULL', label: 'IS NULL' },
  { value: 'IS_NOT_NULL', label: 'IS NOT NULL' },
  { value: 'REGEXP', label: 'REGEXP' },
  { value: 'STARTS_WITH', label: 'STARTS WITH' },
  { value: 'ENDS_WITH', label: 'ENDS WITH' },
  { value: 'CONTAINS', label: 'CONTAINS' },
];

function literal(value: string): string {
  const v = (value || '').trim();
  if (v === '') return "''";
  if (/^-?\d+(\.\d+)?$/.test(v)) return v;
  return `'${v.replace(/'/g, "''")}'`;
}

/** 过滤条件预览的方言上下文：dialect 用于 Oracle 时间常量包装，fields 提供源库原始类型。 */
export interface ConditionSqlContext {
  dialect?: string;
  fields?: FieldDef[];
}

/** 形如 func(...) 的函数调用，允许参数内出现逗号与括号。 */
const SQL_FUNCTION_RE = /^[A-Za-z_][\w$#]*\s*\([\s\S]*\)$/;
/** Oracle 无参时间表达式（也允许写成 CURRENT_DATE() 形式）。 */
const BARE_TIME_EXPR_RE =
  /^(SYSDATE|SYSTIMESTAMP|CURRENT_DATE|CURRENT_TIMESTAMP|LOCALTIMESTAMP)\s*(?:\(\s*\))?$/i;

/** 用户显式输入函数或时间表达式时原样输出，不加引号。 */
function isRawSqlValue(value: string): boolean {
  const v = (value || '').trim();
  if (!v) return false;
  return SQL_FUNCTION_RE.test(v) || BARE_TIME_EXPR_RE.test(v);
}

const DATE_LITERAL_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_LITERAL_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;

interface TemporalLiteral {
  date: string;
  time: string;
  fraction: string;
  hasTime: boolean;
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function validDateParts(year: string, month: string, day: string): boolean {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  return y >= 1 && m >= 1 && m <= 12 && d >= 1 && d <= DAYS_IN_MONTH[m - 1];
}

function validTimeParts(hour: string, minute: string, second: string): boolean {
  return Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59;
}

/** 识别 yyyy-MM-dd 与 yyyy-MM-dd HH:mm[:ss[.fff]]（也接受 T 分隔）。 */
function parseTemporalLiteral(value: string): TemporalLiteral | null {
  const v = (value || '').trim();
  const dateOnly = DATE_LITERAL_RE.exec(v);
  if (dateOnly) {
    const [, y, mo, d] = dateOnly;
    if (!validDateParts(y, mo, d)) return null;
    return { date: `${y}-${mo}-${d}`, time: '00:00:00', fraction: '', hasTime: false };
  }
  const dateTime = DATETIME_LITERAL_RE.exec(v);
  if (!dateTime) return null;
  const [, y, mo, d, h, mi, sec = '00', fraction = ''] = dateTime;
  if (!validDateParts(y, mo, d) || !validTimeParts(h, mi, sec)) return null;
  return {
    date: `${y}-${mo}-${d}`,
    time: `${h}:${mi}:${sec}`,
    fraction: fraction.replace(/\D/g, ''),
    hasTime: true,
  };
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** 只有 Oracle 需要显式转换；MySQL/Doris/DM8 会隐式转换。 */
const TEMPORAL_OPERATORS = new Set([
  'EQ',
  'NE',
  'LT',
  'LTE',
  'GT',
  'GTE',
  'BETWEEN',
  'NOT_BETWEEN',
  'IN',
  'NOT_IN',
]);

function oracleTemporalKind(field: FieldDef | undefined): 'DATE' | 'TIMESTAMP' | null {
  if (!field) return null;
  const raw = String(field.sourceType || field.type || '').trim().toUpperCase();
  if (raw === 'DATE') return 'DATE';
  if (raw.startsWith('TIMESTAMP')) return 'TIMESTAMP';
  return null;
}

function leftFieldOf(row: ConditionRow, ctx?: ConditionSqlContext): FieldDef | undefined {
  const fields = ctx?.fields;
  if (!fields?.length || !row.left) return undefined;
  return (
    fields.find((f) => f.name === row.left) ||
    fields.find((f) => f.name.toLowerCase() === row.left.toLowerCase())
  );
}

/**
 * Oracle DATE/TIMESTAMP 常量按后端规则显式转换，以便命中索引。
 * DATE 只支持秒级精度；TIMESTAMP 保留小数秒并在格式串追加 .FF。
 */
function oracleTemporalValue(
  row: ConditionRow,
  value: string,
  ctx?: ConditionSqlContext,
): string | null {
  if (String(ctx?.dialect || '').trim().toUpperCase() !== 'ORACLE') return null;
  if (!TEMPORAL_OPERATORS.has(row.op)) return null;
  const kind = oracleTemporalKind(leftFieldOf(row, ctx));
  if (!kind) return null;
  const parsed = parseTemporalLiteral(value);
  if (!parsed) return null;

  if (kind === 'DATE') {
    const text = parsed.hasTime ? `${parsed.date} ${parsed.time}` : parsed.date;
    const pattern = parsed.hasTime ? 'YYYY-MM-DD HH24:MI:SS' : 'YYYY-MM-DD';
    return `TO_DATE(${sqlString(text)}, '${pattern}')`;
  }

  const time = parsed.hasTime ? parsed.time : '00:00:00';
  const fraction = parsed.fraction ? `.${parsed.fraction}` : '';
  const text = `${parsed.date} ${time}${fraction}`;
  const pattern = `YYYY-MM-DD HH24:MI:SS${fraction ? '.FF' : ''}`;
  return `TO_TIMESTAMP(${sqlString(text)}, '${pattern}')`;
}

/** 常量值：函数原样、Oracle 时间值自动转换、其余按字面量。 */
function constantExpr(row: ConditionRow, raw: string, ctx?: ConditionSqlContext): string {
  const value = (raw || '').trim();
  if (isRawSqlValue(value)) return value;
  const temporal = oracleTemporalValue(row, value, ctx);
  if (temporal) return temporal;
  return literal(raw);
}

/** IN 列表按顶层逗号切分，引号和函数参数里的逗号不切。 */
function splitTopLevelList(raw: string): string[] {
  const values: string[] = [];
  let current = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      current += ch;
      if (ch === quote) {
        if (raw[i + 1] === quote) {
          current += raw[i + 1];
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      values.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  values.push(current.trim());
  return values;
}

/**
 * IN/NOT_IN 的顶层值若整体被一对匹配的单引号包裹，先剥掉这一对引号，
 * 再交给 constantExpr（函数原样 → Oracle 时间转换 → 字面量），与后端 inValues 一致。
 * 内部成对的 '' 保留，交给 literal 统一转义。
 */
function unwrapOuterSingleQuotes(value: string): string {
  const v = (value || '').trim();
  if (v.length < 2 || v[0] !== "'" || v[v.length - 1] !== "'") return v;
  let inSingle = false;
  for (let i = 0; i < v.length; i += 1) {
    if (v[i] !== "'") continue;
    if (inSingle && v[i + 1] === "'") {
      i += 1;
      continue;
    }
    inSingle = !inSingle;
    // 首个闭合引号不在末尾：不是整体包裹（如 'a' || 'b'），保持原样。
    if (!inSingle && i !== v.length - 1) return v;
  }
  if (inSingle) return v;
  return v.slice(1, -1).trim();
}

function rightSide(row: ConditionRow, alias: string, ctx?: ConditionSqlContext): string {
  if (row.op === 'IS_NULL' || row.op === 'IS_NOT_NULL') return '';
  if (row.rightType === 'FIELD') return alias ? `${alias}.${row.right}` : row.right;
  const op = row.op;
  if (op === 'IN' || op === 'NOT_IN') {
    const parts = splitTopLevelList(row.right || '').map((x) =>
      constantExpr(row, unwrapOuterSingleQuotes(x), ctx),
    );
    return `(${parts.join(', ')})`;
  }
  if (op === 'BETWEEN' || op === 'NOT_BETWEEN') {
    return `${constantExpr(row, row.right, ctx)} AND ${constantExpr(row, row.right2 || '', ctx)}`;
  }
  if (op === 'STARTS_WITH' || op === 'ENDS_WITH' || op === 'CONTAINS') {
    const raw = row.right || '';
    if (isRawSqlValue(raw)) return raw.trim();
    const prefix = op === 'ENDS_WITH' || op === 'CONTAINS' ? '%' : '';
    const suffix = op === 'STARTS_WITH' || op === 'CONTAINS' ? '%' : '';
    return `'${prefix}${raw.replace(/'/g, "''")}${suffix}'`;
  }
  return constantExpr(row, row.right, ctx);
}

export function conditionExpr(
  row: ConditionRow,
  alias = 'a',
  ctx?: ConditionSqlContext,
): string {
  const op = ARITH_OPS[row.op] || row.op;
  const left = row.left ? (alias ? `${alias}.${row.left}` : row.left) : '<field>';
  const right = rightSide(row, alias, ctx);
  return `${left} ${op}${right ? ` ${right}` : ''}`;
}

export function conditionsSql(
  rows: ConditionRow[],
  alias = 'a',
  ctx?: ConditionSqlContext,
): string {
  const valid = (rows || []).filter((r) => r.left);
  if (!valid.length) return '';
  return valid
    .map((row, idx) => {
      const indent = Math.max(0, row.indent || 0);
      const pad = '  '.repeat(indent);
      const prefix = idx === 0 ? '' : `${pad}${row.logic} `;
      return `${prefix}(${conditionExpr(row, alias, ctx)})`;
    })
    .join('\n');
}

