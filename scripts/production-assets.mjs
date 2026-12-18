// The single production allowlist for files copied from public/ into dist/.
// Legacy experiments and source/recovery assets may remain in public/ for local development;
// ship only what the current site, accessible transcripts, and credits actually reference.
// Keep audio names in sync with src/config/audio.config.ts.
export const audioFiles = [
  'amb_electric_hum', 'amb_halogen_buzz', 'amb_radio_static',
  'clock_tick', 'clock_tock', 'radio_on', 'radio_off', 'crt_on', 'crt_off',
  'panel_press', 'lamp_switch', 'paper_shuffle', 'pen_scratch', 'flip_heavy',
].map((name) => `audio/${name}.mp3`);

export const productionAssets = [
  'projection/camera.json', 'projection/interactive.optimized.glb',
  ...['day', 'night'].flatMap((state) => ['2k', '4k', '6k'].map((tier) => `projection/${state}_${tier}.webp`)),
  ...['relay', 'signal', 'dispatch'].flatMap((panel) =>
    ['', '-crt', '-desk'].flatMap((light) => [
      `projection/${panel}${light}.webp`, `projection/${panel}${light}-down.webp`,
    ])),
  ...audioFiles,
  'fonts/punk-kid.ttf', 'fonts/punk-kid-license.txt', 'images/painting.jpg',
  'markdowns/Intelligence Report.md', 'markdowns/Resume- Software Engineering.md',
  'resume/Naif-Lohani-Resume.pdf', 'resume/Naif-Lohani-Resume.svg', 'resume/Naif-Lohani-Resume.json',
];
