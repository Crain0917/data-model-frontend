/**
 * 字段命名契约：
 * - alias / output 是物理列名，只允许 ASCII，供 SQL 与 Doris 使用；
 * - comment 是界面展示名，允许中文，下游统一展示 comment(name)。
 * 计算列创建时分配稳定的 ASCII 物理名，排序、关闭重开、刷新后保持不变。
 */

const PHYSICAL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RANDOM_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function isPhysicalName(value: string | null | undefined): boolean {
  return PHYSICAL_NAME_RE.test(String(value ?? '').trim());
}

function safePrefix(prefix: string): string {
  const value = prefix.replace(/[^A-Za-z0-9_]/g, '');
  return /^[A-Za-z_]/.test(value) ? value : `calc_${value}`;
}

function hash(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i += 1) {
    const code = seed.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2 ^ code, 0x85ebca6b) >>> 0) + i;
  }
  return `${h1.toString(36).padStart(7, '0')}${(h2 >>> 0).toString(36).padStart(7, '0')}`;
}

/** 由稳定种子派生物理名：同一配置每次归一化得到同一个名字。 */
export function stablePhysicalName(seed: string, prefix = 'calc'): string {
  return `${safePrefix(prefix)}_${hash(seed)}`;
}

export function newPhysicalName(prefix = 'calc'): string {
  let salt = '';
  for (let i = 0; i < 6; i += 1) {
    salt += RANDOM_ALPHABET[Math.floor(Math.random() * RANDOM_ALPHABET.length)];
  }
  return `${safePrefix(prefix)}_${Date.now().toString(36).slice(-5)}${salt}`;
}

/**
 * 把历史配置里的旧输出名迁移成物理名：
 * - 已是 ASCII：保留，避免改写旧流程的物理列；
 * - 中文等非法名：按 seed 生成稳定 ASCII 名，旧文本继续作为 comment 展示。
 */
export function resolvePhysicalName(
  current: string | null | undefined,
  seed: string,
  prefix = 'calc',
): { name: string; legacy: string | null } {
  const value = String(current ?? '').trim();
  if (isPhysicalName(value)) return { name: value, legacy: null };
  return { name: stablePhysicalName(seed, prefix), legacy: value || null };
}

/** 物理名去重：冲突时依次追加 _2、_3… */
export function uniquePhysicalName(base: string, used: Set<string>): string {
  const name = isPhysicalName(base) ? base : stablePhysicalName(base);
  if (!used.has(name.toLowerCase())) {
    used.add(name.toLowerCase());
    return name;
  }
  let index = 2;
  while (used.has(`${name}_${index}`.toLowerCase())) index += 1;
  const next = `${name}_${index}`;
  used.add(next.toLowerCase());
  return next;
}

/** comment 默认值：已有 comment → 旧输出名 → 兜底文本。 */
export function defaultComment(comment: unknown, legacy: unknown, fallback: string): string {
  const current = String(comment ?? '').trim();
  if (current) return current;
  const older = String(legacy ?? '').trim();
  if (older) return older;
  return fallback;
}
