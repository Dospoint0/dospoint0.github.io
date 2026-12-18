# Audio sources

Every sound file in this folder named below comes from a **Freesound** recording released under
**Creative Commons 0 (CC0 1.0 Universal Public Domain Dedication)**:
<http://creativecommons.org/publicdomain/zero/1.0/>. I checked the license on each sound's own
Freesound page on 2026-12-11. CC0 does not require attribution, but the authors are still credited here.

The originals were not downloaded, because that needs a Freesound login. Each file was made from the
public HQ preview MP3 on the sound page (`https://cdn.freesound.org/previews/…-hq.mp3`, VBR, about 150–200 kbps),
so each final MP3 has gone through two lossy encodes. Copies of the previews and the processing scripts
(`process.py`, `verify.py`) are kept in `.shots/audio-src/`, which git ignores.

**Common processing for all files:** decoded to 44.1 kHz and downmixed to mono by averaging L and R.
Each file was then cut, filtered as noted, and faded. The files were then peak-normalised so the
decoded MP3 has a sample peak of about −1 dBFS. They were encoded with `libmp3lame` CBR at 128 kbps
(one-shots) or 96 kbps (loops), 44.1 kHz mono, with metadata stripped.

For one-shots, the cut starts 3 ms before the detected transient and has a 3 ms linear fade-in, so the
onset lands at about 3 ms. Loops have 10 ms fades at both ends. The app's runtime crossfade is meant to
hide the seam. Cut times below are seconds into the decoded preview. No sound in this folder was
synthesized.

| Slot file | Title (as on Freesound) | Author | Source page | License | Edits |
|---|---|---|---|---|---|
| `amb_electric_hum.mp3` | Transformer buzz | logant547 | <https://freesound.org/people/logant547/sounds/677736/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Cut 2.5–14.5 s (12 s, chosen as the most stationary section); stereo→mono; HP 25 Hz, LP 10 kHz (removes a faint ~18 kHz whine); 10 ms fades; +14.4 dB to −1 dBFS; 96 kbps |
| `amb_halogen_buzz.mp3` | Room with Buzz Incandescent light bulb | ST303 | <https://freesound.org/people/ST303/sounds/201788/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Cut 53.5–71.5 s (18 s); stereo→mono; HP 150 Hz 4th-order (removes room rumble and keeps the ~4 kHz filament buzz); 10 ms fades; +40.8 dB (very quiet source, so the room/mic noise floor is raised too); 96 kbps. Note: the source is an incandescent "Ilyich" bulb, not a halogen lamp. |
| `amb_radio_static.mp3` | Radio static | clesquir | <https://freesound.org/people/clesquir/sounds/110739/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Cut 71.0–81.0 s (10 s, between tuning events, no voices or music); HP 250 Hz 4th-order; notches at 239.5 Hz (Q 20) and 479.5 Hz (Q 30) to remove mains-hum harmonics; 10 ms fades; +15.8 dB; 96 kbps |
| `clock_tick.mp3` | Mechanical alarm clock is ticking (SLAVA).wav | ST303 | <https://freesound.org/people/ST303/sounds/171043/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | One tick, transient at 22.198 s; cut 22.195–22.348 s (0.15 s), which drops a faint pre-click about 19 dB below the main tick; HP 80 Hz; 3 ms fade-in, 40 ms fade-out; +20.3 dB; 128 kbps |
| `clock_tock.mp3` | Mechanical alarm clock is ticking (SLAVA).wav | ST303 | <https://freesound.org/people/ST303/sounds/171043/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Same recording, tick from the other escapement phase (the clock's tick intervals alternate 0.187/0.213 s), transient at 21.586 s; cut 21.583–21.736 s (0.15 s); HP 80 Hz; 3 ms / 40 ms fades; +20.2 dB; 128 kbps |
| `radio_on.mp3` | old-radio-noise-switchon-ukw.wav | DrNI | <https://freesound.org/people/DrNI/sounds/27512/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Cut 0.579–2.682 s (switch click, then static and the start of tube warm-up); about 70 ms of soft pre-click switch friction removed; 3 ms fade-in, 500 ms fade-out; +5.7 dB; 128 kbps |
| `radio_off.mp3` | old-radio-noise-findstation-switchoff-ukw.wav | DrNI | <https://freesound.org/people/DrNI/sounds/27511/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Cut 49.114–49.950 s (switch-off click, then the static decaying to silence); 3 ms fade-in, 120 ms fade-out; +3.9 dB; 128 kbps |
| `crt_on.mp3` | CRT TV turn on and off | Sanderboah | <https://freesound.org/people/Sanderboah/sounds/838726/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Power-on event: cut 1.376–3.879 s (relay/degauss thunk, then ~15.7 kHz line-whine onset); HP 40 Hz; 3 ms fade-in, 600 ms fade-out; +6.0 dB; 128 kbps |
| `crt_off.mp3` | CRT TV turn on and off | Sanderboah | <https://freesound.org/people/Sanderboah/sounds/838726/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Power-off event from the same recording: cut 9.710–10.750 s (click/crackle, then the whine dying out); HP 40 Hz; 3 ms fade-in, 250 ms fade-out; −0.4 dB; 128 kbps |
| `lamp_switch.mp3` | Bedside Lamp Switch On/Off.wav | simong1006 | <https://freesound.org/people/simong1006/sounds/548156/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | One click from the metal desk lamp's turn switch, transient at 10.879 s; cut 10.876–11.129 s (0.25 s); stereo→mono (identical channels); HP 60 Hz; 3 ms / 80 ms fades; +1.5 dB; 128 kbps |
| `paper_shuffle.mp3` | Paper_Jiggle.wav | SholeColtis | <https://freesound.org/people/SholeColtis/sounds/683428/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Cut 0.538–1.150 s (0.61 s burst of loose sheets rustling); stereo→mono (identical channels); HP 60 Hz; 3 ms / 120 ms fades; +4.4 dB; 128 kbps |
| `pen_scratch.mp3` | Fountainpen_Write_1_Texture | hanasmusic | <https://freesound.org/people/hanasmusic/sounds/841413/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Cut 3.102–4.450 s (a few fountain-pen strokes on textured notebook paper, cut at natural pauses); stereo→mono (identical channels); HP 80 Hz; 3 ms / 80 ms fades; +15.1 dB; 128 kbps |
| `flip_heavy.mp3` | Split Flap Display | ngruber | <https://freesound.org/people/ngruber/sounds/261244/> | [CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/) | Final flap drop of one split-flap run, transient at 17.161 s; cut 17.158–17.481 s (0.32 s); stereo→mono (identical channels); HP 120 Hz (reduces the mechanism's motor hum); 3 ms fade-in, 150 ms fade-out; −0.6 dB; 128 kbps |

The older placeholder files (`crt_on.wav`, `static.wav`, `tick.wav`, `tuned_chime.wav`, `ui_click.wav`,
`ui_hover.wav`) came before this sourcing pass. They are not covered by this table.

**panel_press.mp3** — Original synthesized switch sound for the phone controls. Filtered noise and damped oscillators simulate the catch, impact and spring return. No sampled recordings or royalty payments.
