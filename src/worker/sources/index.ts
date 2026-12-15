import { sanFranciscoAdapter } from './san-francisco';
import { seattleAdapter } from './seattle';
import type { SourceAdapter } from './types';

export const ADAPTERS: readonly SourceAdapter[] = [
  seattleAdapter as SourceAdapter,
  sanFranciscoAdapter as SourceAdapter,
];

export function getAdapter(boardId: string): SourceAdapter | undefined {
  return ADAPTERS.find((adapter) => adapter.board.id === boardId);
}
