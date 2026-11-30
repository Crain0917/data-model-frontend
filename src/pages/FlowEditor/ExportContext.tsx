import { createContext, useContext } from 'react';

export interface ExportActionValue {
  onExport: (nodeId: string) => void;
}

const ExportActionContext = createContext<ExportActionValue | null>(null);

export const ExportActionProvider = ExportActionContext.Provider;

export function useNodeExport(): ExportActionValue | null {
  return useContext(ExportActionContext);
}
