import { Color, MeshBasicMaterial, type IUniform } from 'three';
import { hoverConfig } from '../config/hover.config';
import type { NavGroup, SceneModel } from '../types';
import { hoverFragmentPars, hoverFragmentTint, hoverVertexPars, hoverVertexWorld } from '../shaders/hoverTint.glsl';

export interface HoverUniforms {
  color: IUniform<Color>;
  strength: IUniform<number>;
  noiseScale: IUniform<number>;
  grimeScale: IUniform<number>;
  grimeMix: IUniform<number>;
  emissive: IUniform<number>;
}

interface HoverEntry {
  group: NavGroup;
  uniforms: HoverUniforms;
  target: number;
}

/**
 * One noisy tint shader shared by the project's unlit materials. Strengths are
 * faded in JS, not per-frame shader recompiles.
 */
export class HoverTint {
  private readonly entries = new Map<string, HoverEntry>();
  private hoveredId: string | null = null;

  constructor(model: SceneModel) {
    for (const group of model.nav.values()) {
      const uniforms: HoverUniforms = {
        color: { value: new Color(hoverConfig.color) },
        strength: { value: 0 },
        noiseScale: { value: hoverConfig.noiseScale },
        grimeScale: { value: hoverConfig.grimeScale },
        grimeMix: { value: hoverConfig.grimeMix },
        emissive: { value: hoverConfig.emissiveBoost },
      };
      const entry: HoverEntry = { group, uniforms, target: 0 };
      this.entries.set(group.id, entry);

      for (const material of group.materials) {
        if (!(material instanceof MeshBasicMaterial)) continue;
        if (hoverConfig.skipScreenMaterials && /display|screen|canvas/i.test(material.name)) continue;
        this.patchMaterial(material, uniforms);
      }
    }
  }

  private patchMaterial(material: MeshBasicMaterial, uniforms: HoverUniforms): void {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uHoverColor = uniforms.color;
      shader.uniforms.uHoverStrength = uniforms.strength;
      shader.uniforms.uHoverNoiseScale = uniforms.noiseScale;
      shader.uniforms.uHoverGrimeScale = uniforms.grimeScale;
      shader.uniforms.uHoverGrimeMix = uniforms.grimeMix;
      shader.uniforms.uHoverEmissive = uniforms.emissive;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${hoverVertexPars}`)
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\n${hoverVertexWorld}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${hoverFragmentPars}`)
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${hoverFragmentTint}`);
    };
    material.customProgramCacheKey = () => 'attic-hover-tint-v1';
    material.needsUpdate = true;
  }

  setHovered(id: string | null): void {
    if (this.hoveredId === id) return;
    this.hoveredId = id;
    for (const [key, entry] of this.entries) {
      entry.target = key === id ? hoverConfig.strength : 0;
    }
  }

  clear(): void {
    this.setHovered(null);
  }

  refreshSettings(): void {
    const color = new Color(hoverConfig.color);
    for (const entry of this.entries.values()) {
      entry.uniforms.color.value.copy(color);
      entry.uniforms.noiseScale.value = hoverConfig.noiseScale;
      entry.uniforms.grimeScale.value = hoverConfig.grimeScale;
      entry.uniforms.grimeMix.value = hoverConfig.grimeMix;
      entry.uniforms.emissive.value = hoverConfig.emissiveBoost;
    }
  }

  update(delta: number): void {
    const fadeIn = 1 - Math.exp(-delta / Math.max(0.001, hoverConfig.fadeInMs / 1000));
    const fadeOut = 1 - Math.exp(-delta / Math.max(0.001, hoverConfig.fadeOutMs / 1000));
    for (const entry of this.entries.values()) {
      const rate = entry.target > entry.uniforms.strength.value ? fadeIn : fadeOut;
      entry.uniforms.strength.value += (entry.target - entry.uniforms.strength.value) * rate;
      if (Math.abs(entry.target - entry.uniforms.strength.value) < 0.0002) {
        entry.uniforms.strength.value = entry.target;
      }
    }
  }

  uniformsFor(id: string): HoverUniforms | null {
    return this.entries.get(id)?.uniforms ?? null;
  }

  getStrength(id: string): number {
    return this.entries.get(id)?.uniforms.strength.value ?? 0;
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      for (const material of entry.group.materials) {
        if (material instanceof MeshBasicMaterial) material.onBeforeCompile = () => {};
      }
    }
    this.entries.clear();
  }
}
