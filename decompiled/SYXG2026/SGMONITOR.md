# SG Formant Singing monitor

Choose a local SG song in the player. With SG_mura.MID, watch channel 1 at about 15.67 seconds. The first note is C5, velocity 98, with preset F-NMusic. Lower AWM2 to isolate the voice. SG meters are upstream of the player fader, so they continue to move while muted.

## Reading the display

- The preset comes from sg_program_name. Note and velocity follow the current MIDI key. They clear at note-off even when a release is audible.
- Expression (CC11), modulation (CC1), channel volume (CC7) and pitch bend show MIDI input. The graph uses pink for notes and mint for expression. Pitch bend is signed around zero.
- PhoneSEQ shows the last accepted Yamaha F0 43 1n 5D 03 0p 00 message. P is the raw part nibble. Each pair contains a phone number and a duration code in hexadecimal. SP denotes an optional trailing special symbol. The code at voice offset 0x22 selects matching phones in pink. Repeated matches can light together. The register gives no unique cursor for a repeated phone. The 12 Hz display may miss short changes. See [Yamaha SG Lyric Editor, p. 22](https://jp.yamaha.com/files/download/other_assets/2/316492/SGLyricEditorJ.pdf#page=22).
- In the tested 480 PPQN SG_mura.MID, all 110 PhoneSEQ messages lead their respective note by five ticks. Eight end in SP 7E. The first payload is 30 0D 03 00. The vowel hints for codes 1 through 5 and mouth poses are estimates based on this song. The display does not transcribe lyrics.
- Yamaha describes eight voiced and six unvoiced formants in [its synthesis tutorial, p. 13](https://jp.yamaha.com/files/download/other_assets/5/321735/read_sg.pdf#page=13). The [voice controls on p. 48](https://jp.yamaha.com/files/download/other_assets/5/321735/read_sg.pdf#page=48) include dictionary morphing, coarticulation and consonant timing. The tutorial covers PLG100-SG. Its conceptual model does not establish a one-to-one register map for this software engine.
- The meter taps the four signed words at 0x121454 after each tone or noise kernel, before individual lane gating. It takes the maximum absolute value per slot across both banks between reads. The two four-lane groups per kernel are shown as eight physical slots. A lane may be muted downstream or unused. Lane numbers do not imply formant numbers.
- Output RMS and peak use the higher absolute sample of the two main channels at each frame over the display interval. The waveform shows the most recent 512 samples. The spectrum uses a 1024-point Hann window at 44.1 kHz with a pink smoothed power envelope. The largest non-DC bin may be a harmonic. Filter center frequencies and bandwidths remain unverified.

## C and WebAssembly

Include [sg_portable.h](../SG/portable/sg_portable.h) and use one owner per player. Enable meters once, then read at display intervals on the render thread. Copy before crossing threads.

~~~c
sg_meter_enable(player, 1);
/* After processing MIDI and rendering audio, read channel 1. */
const SgMonitor *view = sg_monitor(player, 0);
if (view) {
    SgMonitor snapshot = *view;
    /* Read snapshot.sequence up to snapshot.length. */
    (void)snapshot;
}
~~~

Channels 0 through 15 select the MIDI controls. Peaks, gains, selected phone and most recent PhoneSEQ belong to the whole SG instance. The sequence buffer holds at most 128 bytes. Reading clears only the accumulated peaks. The web player keeps the data with its audio buffer to avoid displaying the render-ahead position.

With Playwright, Chrome, a local web build and the private MIDI file available, run from the repository root:

~~~sh
node decompiled/SYXG2026/test-singer.cjs example/SG_mura.MID
~~~
