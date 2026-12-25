# DX envelope and XG sends

Run node decompiled/PLG/test-dsr.mjs with DX_ROM pointing at the combined dump, or use the sibling AP AN Live resource paths. The test boots the firmware, selects 35/1/0 and exercises key down, CC64, key up and pedal up. It also checks mid-block CC91/93/94 and XG part addresses 12/13/14 hex on the three stereo send buses.

The older S-MU2000 renderer advanced each attenuation by 0.00004 * 2^(rate/4) per frame and discarded fractional attenuation before mixing. Its envelope is no longer a reference for the revised DX branch. The updated branch uses the 6-bit rates observed at 0x020..03f, levels at 0x000..01f, and a Q8 log gain clock derived from [DX7 measurements](https://github.com/google/music-synthesizer-for-android/blob/master/wiki/Dx7Envelope.wiki). The EG clock runs at the 44.1 kHz board sample rate with operator hold, key code 0xc0 and rate scaling 0x50 based on the [FSVR YMP706 model](https://github.com/musicastudio/FSVR/blob/main/src/tonegen/envelope.h) and [FS1R calibration](https://github.com/musicastudio/FSVR/blob/main/src/fs1r/cal.h). This is an engineering model for YMP706, pending direct chip measurements. The XG host applies linear send scaling and its own effects, not a decoded board MDSP. Variation needs a system effect configured by the song.

At C4 velocity 100 the original E.PIANO1 dry left RMS from 900 to 1000 ms was 0.0002. The revised model measured 0.0973. Pedal held across key-up retains the note until CC64 clears. These values characterize model behavior and are not a hardware calibration.


