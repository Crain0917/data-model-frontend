export interface LabeledField {
  name: string;
  comment?: string | null;
}

/**
 * 字段展示规则：有 comment 时显示 `comment(column)`，否则只显示 column。
 * 存储、dag_json 与 SQL 执行始终使用 name，展示函数只作用于界面。
 */
export function fieldLabel(field: LabeledField | null | undefined): string {
  if (!field) return '';
  const name = field.name ?? '';
  const comment = (field.comment || '').trim();
  return comment && comment !== name ? `${comment}(${name})` : name;
}
