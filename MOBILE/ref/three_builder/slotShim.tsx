import type { ReactNode } from 'react';
export function ModelAssetSlot({ children }: { glbUrl?: string | null; children: ReactNode }) {
  return <group>{children}</group>;
}
