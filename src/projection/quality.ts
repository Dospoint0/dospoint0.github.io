export const projectionTiers = {
  '2k': { width: 1920, height: 1080 },
  '4k': { width: 3840, height: 2160 },
  '6k': { width: 5760, height: 3240 },
} as const;

export type ProjectionTier = keyof typeof projectionTiers;
export type ProjectionQualityMode = 'auto' | 'low' | 'high' | 'ultra';

const tierOrder = ['2k', '4k', '6k'] as const;
export const authoredProjectionZoom = 2.22;

export interface ProjectionQualityInputs {
  /** Dimensions of the fitted projection in CSS pixels, after letterboxing. */
  fittedWidth: number;
  fittedHeight: number;
  /** Actual renderer DPR, after any pixel-ratio or backing buffer caps. */
  effectiveDpr: number;
  maxTextureSize: number;
  mode?: ProjectionQualityMode;
  /** Typical/master-frame magnification, not the maximum of all cameras. Defaults to
   * the authored focus zoom; an exceptional terminal close-up is an opt-in budget. */
  expectedZoom?: number;
  saveData?: boolean;
  effectiveType?: string;
  /** Coarse device memory in GiB, when exposed by the browser. */
  deviceMemory?: number;
  /** Caller observed sustained slow rendering, not a single slow frame. */
  slowRendering?: boolean;
}

const isPositive = (value: number): boolean => Number.isFinite(value) && value > 0;

/** Returns the smallest tier covering expected output, bounded by the auto budgets
 * and the GPU limit. Manual modes ignore soft budgets, but not GPU compatibility. */
export function selectProjectionTier({
  fittedWidth, fittedHeight, effectiveDpr, maxTextureSize, mode = 'auto',
  expectedZoom = authoredProjectionZoom, saveData, effectiveType, deviceMemory, slowRendering,
}: ProjectionQualityInputs): ProjectionTier | null {
  if (!isPositive(maxTextureSize)) return null;
  const compatible = tierOrder.filter((tier) => {
    const { width, height } = projectionTiers[tier];
    return width <= maxTextureSize && height <= maxTextureSize;
  });
  if (compatible.length === 0) return null;
  if (mode === 'low') return '2k';
  if (mode === 'high') return compatible[1] ?? '2k';
  if (mode === 'ultra') return compatible[compatible.length - 1];

  const memory = deviceMemory !== undefined && isPositive(deviceMemory) ? deviceMemory : Infinity;
  if (saveData || effectiveType === 'slow-2g' || effectiveType === '2g' || memory <= 2 || slowRendering) {
    return '2k';
  }
  const ceiling = effectiveType === '3g' || memory <= 4 ? compatible.slice(0, 2) : compatible;
  if (!isPositive(fittedWidth) || !isPositive(fittedHeight) || !isPositive(effectiveDpr)) return '2k';

  const zoom = isPositive(expectedZoom) ? Math.max(1, expectedZoom) : authoredProjectionZoom;
  const width = fittedWidth * effectiveDpr * zoom;
  const height = fittedHeight * effectiveDpr * zoom;
  return ceiling.find((tier) => {
    const size = projectionTiers[tier];
    return width <= size.width && height <= size.height;
  }) ?? ceiling[ceiling.length - 1];
}

/** Approximate GPU storage for one uncompressed RGBA8 texture with an optional
 * full mip chain. Not a WebP transfer-size or driver-allocation estimate. */
export function estimateProjectionTextureBytes(tier: ProjectionTier, mipmaps = true): number {
  let { width, height }: { width: number; height: number } = projectionTiers[tier];
  let pixels = width * height;
  while (mipmaps && (width > 1 || height > 1)) {
    width = Math.max(1, Math.floor(width / 2));
    height = Math.max(1, Math.floor(height / 2));
    pixels += width * height;
  }
  return 4 * pixels;
}

/** Resident GPU estimate for the matched day/night pair, excluding staging buffers. */
export function estimateProjectionPairBytes(tier: ProjectionTier, mipmaps = true): number {
  return 2 * estimateProjectionTextureBytes(tier, mipmaps);
}
