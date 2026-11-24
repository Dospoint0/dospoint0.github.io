import type { CameraPoseConfig } from '../types';

/**
 * Camera behaviour.
 *
 * ⚠️ PLACEHOLDER / SOURCE NOTE
 * The supplied home.glb contains no cameras at all. These poses were extracted
 * from /home/nlohani/blender/Website0.9.blend (Blender is Z-up; values below are
 * converted to glTF/three Y-up coordinates). If a future export includes the
 * CAM_ objects they win over these fallbacks automatically.
 */
export const cameraConfig = {
  homeCamera: 'CAM_home',
  homeFallback: {
    // Blender CAM_home (0.7034, 0, 1.0775) → glTF +Y up.
    position: [0.703447, 1.077514, 0],
    quaternion: [-0.033924, 0.706293, 0.033926, 0.706292],
    fov: 22.8952,
  } satisfies CameraPoseConfig,

  focusFallbacks: {
    CAM_focus_picture: {
      position: [-1.388984, 0.867261, 0.317495],
      quaternion: [0.029989, 0.824095, -0.043754, 0.563963],
      fov: 22.8952,
    },
    // The .blend calls this CAM_focus_display. The contract name is used here;
    // CAM_focus_display is also accepted as an alias.
    CAM_focus_computer: {
      position: [-1.26148, 0.942143, 0.004611],
      quaternion: [-0.109785, 0.696275, 0.109066, 0.700894],
      fov: 22.8952,
    },
    CAM_focus_clock: {
      position: [-0.822213, 0.846241, 0.130686],
      quaternion: [-0.051826, 0.820669, 0.075407, 0.56403],
      fov: 22.8952,
    },
    CAM_focus_radio: {
      position: [-0.52, 0.96, 0],
      quaternion: [-0.078838, 0.50541, 0.046439, 0.858015],
      fov: 22.8952,
    },
    // The .blend calls this CAM_focus_page. Contract name aliased below.
    CAM_focus_notebook: {
      position: [-1.389169, 0.949881, 0.361566],
      quaternion: [-0.275944, 0.719386, 0.496417, 0.399886],
      fov: 22.8952,
    },
  } satisfies Record<string, CameraPoseConfig>,

  /** Contract name → names used by the actual Blender file / future exports. */
  cameraAliases: {
    CAM_home: [],
    CAM_focus_picture: [],
    CAM_focus_computer: ['CAM_focus_display'],
    CAM_focus_clock: [],
    CAM_focus_radio: [],
    CAM_focus_notebook: ['CAM_focus_page'],
  } as Record<string, string[]>,

  /** Distance along CAM_home's forward used as the resting look target. */
  homeLookDistance: 2.7,

  home: {
    /** Back the resting camera up on narrow aspect ratios so every NAV_ object
     *  remains reachable (the CAM_home composition was framed for 16:9). */
    fitToNav: true,
    fitMargin: 1.06,
    maxDistance: 12,
  },

  /** Idle drift + mouse parallax (subtle by design). */
  drift: {
    positionAmplitude: 0.017,
    rotationAmplitudeDeg: 0.42,
    speed: 0.085,
    mouseParallax: 0.05,
    damping: 4.5,
  },

  hover: {
    /** 0..1 amount the look target slides toward the object centre. */
    panStrength: 0.16,
    /** Metres the camera dollies toward the object. */
    zoomStrength: 0.055,
    /** Weight fade duration + easing when a NAV_ object is hovered / unhovered. */
    durationMs: 620,
    easing: 'power2.out',
    reducedMotionScale: 0.25,
  },

  focus: {
    fitMargin: 1.14,
    minDistance: 0.32,
    maxDistance: 12,
    durationMs: 1050,
    easing: 'power3.inOut',
    homeDurationMs: 950,
    /** Extra room reserved for the DOM close/back HUD. */
    hudPadding: 0.015,
  },


  reducedMotion: {
    disableDrift: true,
    durationScale: 0.06,
  },

  limits: {
    minFov: 12,
    maxFov: 75,
  },
};

export type CameraConfig = typeof cameraConfig;
