# DX Modular Plug-in Voice playback

The player decodes Yamaha model 64h plug-in voices in the MIDI stream. In Auto, leave the DX voice selection unpinned and choose the local DX ROM. A file with embedded voice blocks supplies the setups itself. Standalone librarian dumps and SmartMedia banks are separate formats.

## Routing

The CS host sends a common block (4C 70), level and sends (4C 00), reverb (01), chorus (02), insertion (03), controller sets (05), element (10) and board data (20). Complete blocks are length and Yamaha checksum checked. Voice selection commits the staged scene at the event frame, including changes inside a 128-frame block. Reset clears both scene and element edits. A later board block restores previously changed offsets.

The board receives native 62h part messages for operator offsets. For example a write at 4C 20 0A is routed to 60 00 16 on the local DX board. In the local SH trace for 83/0/4 the command changed operator attenuation while the key was held. The four live addresses in the supplied demo are 07, 08, 0A and 0B. The implementation models the first 13 voice offsets and does not implement arbitrary editor dumps or controller matrices.

The host path is voice EQ → insertion → dry plus stereo modulation/delay and reverb returns. The chorus return has a separate reverb send. Modular voices bypass the extra XG sends. XG playback without a host scene retains its normal mixer path. The modeled families cover the tremolo, harmonic enhancer, chorus, flanger, control delay, tempo delay, tempo cross delay, hall, room and stage settings in the supplied setup blocks. Tempo delays use the voice tempo. The compact control-delay scale is interpolated around the measured 300 ms point. Cross-delay feedback and damping follow the packed system parameter order. A full voice reload clears a latched sustain pedal, while normal note-off and program events preserve pedal semantics. The 44.1 kHz DSP is an approximation, including parameter scaling, room diffusion, feedback loss, EQ and modulation. It does not execute the CS6x effects processor. Unsupported algorithms are bypassed.

## Local regression

From this folder, use the user's local combined DX ROM via DX_ROM and run node test-modular.mjs followed by the local path to 02COLORS.MID as its argument. The test reads setup messages, validates block counts and checksums, checks timed firmware routing and measures the stereo impulse tail. The test copies no song, reference recording or ROM into the player.

References: [CS6x/CS6R Data List pp. 17–20, 37](https://data.yamaha.com/files/download/other_assets/3/318083/CS6xE2.PDF#page=37) and [PLG150-DX Owner's Manual pp. 16, 49, 53](https://usa.yamaha.com/files/download/other_assets/0/319440/plg150dx_1.pdf#page=16).

