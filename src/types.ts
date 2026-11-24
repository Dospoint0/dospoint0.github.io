import type { Object3D, PerspectiveCamera, Mesh, Material, Texture, BufferGeometry, MeshBasicMaterial } from 'three';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type NavId = string;
export type AudioSlotName = 'crt_on' | 'static' | 'tick' | 'ui_hover' | 'ui_click' | 'tuned_chime';

export interface CameraPoseConfig {
  /** glTF-space position. */
  position: Vec3;
  /** glTF-space quaternion (x, y, z, w). */
  quaternion: Quat;
  /** Vertical FOV in degrees, matching PerspectiveCamera.fov. */
  fov: number;
}

export type ToneMappingName =
  | 'None'
  | 'Linear'
  | 'Reinhard'
  | 'Cineon'
  | 'ACESFilmic'
  | 'AgX'
  | 'Neutral';

export type PageActionType = 'external' | 'crt' | 'radio' | 'notebook';
export type PageTarget = 'same-tab' | 'new-tab';
export type TransitionKind = 'warp' | 'clock' | 'crt' | 'none';
export type WarpMode = 'ripple' | 'liquid' | 'spiral';
export type TextFitMode = 'box-height' | 'fixed';
export type PaintingFitMode = 'cover' | 'contain';
export type TuningMode = 'auto' | 'dial';

export interface PageAudioCues {
  hover?: AudioSlotName;
  click?: AudioSlotName;
  transition?: AudioSlotName[];
}

export interface PageTransitionConfig {
  type: TransitionKind;
  durationMs: number;
  /** Time spent looking at the object before the shader transition begins. */
  holdMs: number;
  warpMode?: WarpMode;
  fadeColor?: string;
  cancelable?: boolean;
}

export interface PicturePageParams {
  imagePath: string;
  fitMode: PaintingFitMode;
  matteColor: string;
  zoom: number;
  offset: [number, number];
  flipX: boolean;
  flipY: boolean;
  rotate90: boolean;
}

export interface LaptopPageParams {
  profileUrl: string;
  screenWidth: number;
  screenHeight: number;
  /** Show a DOM link while the CRT view is focused. */
  showProfileLink: boolean;
}

export interface ClockPageParams {
  tickStartIntervalMs: number;
  tickEndIntervalMs: number;
}

export interface RadioPageParams {
  openDelayMs: number;
  zoomBeforeOpen: boolean;
}

export interface NotebookPageParams {
  /** Reserved for the future resume-plane extension. */
  note: string;
}

export type PageParams =
  | PicturePageParams
  | LaptopPageParams
  | ClockPageParams
  | RadioPageParams
  | NotebookPageParams;

export interface PageConfig {
  id: string;
  objectName: string;
  label: string;
  descriptor: string;
  action: {
    type: PageActionType;
    url?: string;
    target?: PageTarget;
  };
  focusCamera: string;
  /** Optional smaller object used for camera fit (e.g. the canvas plane). */
  focusObjectName?: string;
  focusOffset?: Vec3;
  focusMargin?: number;
  transition: PageTransitionConfig;
  audio: PageAudioCues;
  params: PageParams;
  visibleInMenu?: boolean;
}

export interface NavGroup {
  id: NavId;
  page: PageConfig;
  root: Object3D;
  meshes: Mesh[];
  materials: Material[];
  box: import('three').Box3;
}

export interface SceneWarning {
  kind: 'camera' | 'object' | 'optional';
  name: string;
  detail: string;
}

export interface SceneModel {
  root: Object3D;
  byName: Map<string, Object3D>;
  cameras: Map<string, PerspectiveCamera>;
  nav: Map<NavId, NavGroup>;
  interactiveMeshes: Mesh[];
  labelAnchor: Object3D | null;
  canvasMesh: Mesh | null;
  displayMesh: Mesh | null;
  glassMesh: Mesh | null;
  allMeshes: Mesh[];
  basicMaterials: MeshBasicMaterial[];
  textures: Texture[];
  geometries: BufferGeometry[];
  warnings: SceneWarning[];
  dispose: () => void;
}

/** Internal system contract used by Interaction / CameraRig / Transitions. */
export interface PageActionContext {
  page: PageConfig;
  source: 'pointer' | 'keyboard' | 'menu' | 'touch';
}
