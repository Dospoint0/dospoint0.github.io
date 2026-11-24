import type {
  ClockPageParams,
  LaptopPageParams,
  NotebookPageParams,
  PageConfig,
  PicturePageParams,
  RadioPageParams,
} from '../types';

/**
 * Every interactive page lives here. To add a new page:
 *   1. Add a NAV_<name> empty + children in Blender, and a CAM_focus_<name>.
 *   2. Add one entry below (and, if needed, a fallback camera pose).
 *   3. Add its label to the wall text (it comes from `label` automatically).
 *
 * URLs wrapped in REPLACE_WITH_ are intentional placeholders.
 */
export const pagesConfig: PageConfig[] = [
  {
    id: 'picture',
    objectName: 'NAV_picture',
    label: 'LinkedIn',
    descriptor: 'The framed painting',
    action: {
      type: 'external',
      url: 'https://www.linkedin.com/in/REPLACE_WITH_YOUR_HANDLE/',
      target: 'same-tab',
    },
    focusCamera: 'CAM_focus_picture',
    focusObjectName: 'fancy_picture_frame_01_canvas',
    focusMargin: 1.025,
    transition: {
      type: 'warp',
      warpMode: 'liquid',
      durationMs: 1700,
      holdMs: 520,
      fadeColor: '#0b0c0a',
      cancelable: true,
    },
    audio: { hover: 'ui_hover', click: 'ui_click', transition: [] },
    params: {
      imagePath: 'images/painting.jpg',
      fitMode: 'cover',
      matteColor: '#12130f',
      zoom: 1.02,
      offset: [0, 0],
      // The canvas mesh's UVs run right-to-left and bottom-to-top relative
      // to the wall; these defaults correct that. Toggle in ?debug if needed.
      flipX: true,
      flipY: true,
      rotate90: false,
    } satisfies PicturePageParams,
  },
  {
    id: 'laptop',
    objectName: 'NAV_laptop',
    label: 'GitHub',
    descriptor: 'The old terminal',
    action: {
      type: 'crt',
      url: 'https://github.com/Dospoint0',
      target: 'new-tab',
    },
    focusCamera: 'CAM_focus_computer',
    focusObjectName: 'classic_laptop_display',
    focusMargin: 1.045,
    transition: {
      type: 'crt',
      durationMs: 1300,
      holdMs: 220,
      cancelable: false,
    },
    audio: { hover: 'ui_hover', click: 'ui_click', transition: ['crt_on'] },
    params: {
      profileUrl: 'https://github.com/Dospoint0',
      screenWidth: 1024,
      screenHeight: 832,
      showProfileLink: true,
    } satisfies LaptopPageParams,
  },
  {
    id: 'clock',
    objectName: 'NAV_clock',
    label: 'Schedule',
    descriptor: 'The mantel clock',
    action: {
      type: 'external',
      url: 'https://REPLACE_WITH_YOUR_USERNAME.github.io/REPLACE_WITH_SCHEDULER_REPO/',
      target: 'same-tab',
    },
    focusCamera: 'CAM_focus_clock',
    focusObjectName: 'mantel_clock_01',
    focusMargin: 1.16,
    transition: {
      type: 'clock',
      warpMode: 'spiral',
      durationMs: 2050,
      holdMs: 500,
      fadeColor: '#0a0906',
      cancelable: true,
    },
    audio: { hover: 'ui_hover', click: 'ui_click', transition: [] },
    params: {
      tickStartIntervalMs: 620,
      tickEndIntervalMs: 165,
    } satisfies ClockPageParams,
  },
  {
    id: 'radio',
    objectName: 'NAV_radio',
    label: 'Contact',
    descriptor: 'The valve radio',
    action: { type: 'radio' },
    focusCamera: 'CAM_focus_radio',
    focusObjectName: 'vintage_radio_transceiver',
    focusMargin: 1.42,
    transition: { type: 'none', durationMs: 650, holdMs: 0 },
    audio: { hover: 'ui_hover', click: 'ui_click' },
    params: {
      openDelayMs: 420,
      zoomBeforeOpen: true,
    } satisfies RadioPageParams,
  },
  {
    id: 'notebook',
    objectName: 'NAV_notebook',
    label: 'Resume',
    descriptor: 'The open notebook',
    action: { type: 'notebook' },
    focusCamera: 'CAM_focus_notebook',
    focusObjectName: 'binder_notebook',
    focusMargin: 1.3,
    transition: { type: 'none', durationMs: 800, holdMs: 0 },
    audio: { hover: 'ui_hover', click: 'ui_click' },
    params: { note: 'placeholder page' } satisfies NotebookPageParams,
  },
];

export const pageById = new Map(pagesConfig.map((page) => [page.id, page]));
export const pageByObject = new Map(pagesConfig.map((page) => [page.objectName, page]));
export const navObjectNames = pagesConfig.map((page) => page.objectName);
export const interactivePageIds = pagesConfig.map((page) => page.id);
