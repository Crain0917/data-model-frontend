import { useMemo } from 'react';
import {
  BaseEdge,
  Position,
  getBezierPath,
  type EdgeProps,
} from '@xyflow/react';

const BEND_MIN = 40;
const BEND_MAX = 140;
const BEND_RATIO = 0.22;

function clampBend(distance: number): number {
  return Math.min(BEND_MAX, Math.max(BEND_MIN, distance * BEND_RATIO));
}

interface PathParams {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
}

/**
 * 近端缓弯：长主干沿源 y 直行，只在目标附近 bend 宽度内做三次贝塞尔 S 弯。
 * 支持 Right→Left 水平入线，以及 Right→Top/Bottom 的上下手柄入线。
 * 水平对齐走直线；回连/短距离/其他手柄方向回退整段平滑贝塞尔。
 */
export function nearEndPath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
}: PathParams): string {
  const horizontal = sourcePosition === Position.Right && targetPosition === Position.Left;
  const verticalTarget =
    sourcePosition === Position.Right &&
    (targetPosition === Position.Top || targetPosition === Position.Bottom);

  if (!horizontal && !verticalTarget) {
    const [fallback] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
    return fallback;
  }

  const dx = targetX - sourceX;
  const dy = targetY - sourceY;

  if (horizontal && Math.abs(dy) < 1) {
    return `M ${sourceX},${sourceY} L ${targetX},${targetY}`;
  }

  const bend = clampBend(dx);
  if (dx <= 0 || dx < bend * 1.5) {
    const [fallback] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
    });
    return fallback;
  }

  const junctionX = targetX - bend;
  const control = bend * 0.55;

  if (horizontal) {
    return [
      `M ${sourceX},${sourceY}`,
      `L ${junctionX},${sourceY}`,
      `C ${junctionX + control},${sourceY} ${targetX - control},${targetY} ${targetX},${targetY}`,
    ].join(' ');
  }

  // 上下手柄：末段先水平再竖直进入，P2 放在目标上方/下方，保证箭头切线与手柄方向一致。
  const approachY = targetY + (targetPosition === Position.Top ? -control : control);
  return [
    `M ${sourceX},${sourceY}`,
    `L ${junctionX},${sourceY}`,
    `C ${junctionX + control},${sourceY} ${targetX},${approachY} ${targetX},${targetY}`,
  ].join(' ');
}

export default function NearEndEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
}: EdgeProps) {
  const path = useMemo(
    () => nearEndPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }),
    [sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition],
  );

  return (
    <BaseEdge
      id={id}
      path={path}
      style={style}
      markerEnd={markerEnd}
      interactionWidth={20}
    />
  );
}
