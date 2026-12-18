export type AudioSlotName =
  | 'amb_electric_hum' | 'amb_halogen_buzz' | 'amb_radio_static' | 'clock_tick' | 'clock_tock'
  | 'radio_on' | 'radio_off' | 'crt_on' | 'crt_off' | 'panel_press' | 'lamp_switch' | 'paper_shuffle' | 'pen_scratch' | 'flip_heavy'
  // Legacy dev-only attic route.
  | 'static' | 'tick' | 'ui_hover' | 'ui_click' | 'tuned_chime';
