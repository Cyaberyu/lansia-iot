import { Component, Suspense, type ReactNode } from 'react';
import { Clone, useGLTF } from '@react-three/drei';

export interface ModelAssetSlotProps {
  /**
   * Optional path or URL to a compressed .glb asset (< 3 MB).
   * When omitted, loading, or unavailable, renders the procedural Three.js children.
   */
  glbUrl?: string | null;
  glbScale?: number | [number, number, number];
  glbPosition?: [number, number, number];
  glbRotation?: [number, number, number];
  children: ReactNode;
}

interface GlbSceneContentProps {
  url: string;
  scale?: number | [number, number, number];
  position?: [number, number, number];
  rotation?: [number, number, number];
}

function GlbSceneContent({
  url,
  scale = 1,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
}: GlbSceneContentProps) {
  const gltf = useGLTF(url);
  return (
    <Clone
      object={gltf.scene}
      scale={scale}
      position={position}
      rotation={rotation}
      castShadow
      receiveShadow
    />
  );
}

interface AssetErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

interface AssetErrorBoundaryState {
  hasError: boolean;
}

class AssetErrorBoundary extends Component<
  AssetErrorBoundaryProps,
  AssetErrorBoundaryState
> {
  public override state: AssetErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): AssetErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidUpdate(prevProps: AssetErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.children !== this.props.children) {
      this.setState({ hasError: false });
    }
  }

  public override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

/**
 * Reusable 3D Asset Slot wrapper:
 * Starts with crisp procedural Three.js geometry and seamlessly swaps to a compressed .glb
 * asset via `glbUrl` without altering parent kinematics or Quaternion.slerp logic.
 */
export function ModelAssetSlot({
  glbUrl,
  glbScale,
  glbPosition,
  glbRotation,
  children,
}: ModelAssetSlotProps) {
  const proceduralFallback = <group>{children}</group>;

  if (!glbUrl || glbUrl.trim().length === 0) {
    return proceduralFallback;
  }

  return (
    <AssetErrorBoundary fallback={proceduralFallback}>
      <Suspense fallback={proceduralFallback}>
        <GlbSceneContent
          url={glbUrl}
          scale={glbScale}
          position={glbPosition}
          rotation={glbRotation}
        />
      </Suspense>
    </AssetErrorBoundary>
  );
}
