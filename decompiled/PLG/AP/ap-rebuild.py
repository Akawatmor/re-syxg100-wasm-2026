"""Build a private AP probe using existing MAME + AP objects. No ROM copying."""
from pathlib import Path
import subprocess,os,sys
src=Path(sys.argv[1]).resolve()
mame=Path(sys.argv[2]).resolve()
out=Path('target/ap-dsr').resolve()
out.mkdir(parents=True,exist_ok=True)
code=(src/'ap_swx00.cpp').read_text()
# Rate bit 7 selects immediate decay at key-on. Only 128 step slots exist.
for param in ['attack','decay']:
    key=f'm_global_step[m_{param}[chan] >> 8]'
    assert code.count(key)==1
    code=code.replace(key,f'm_global_step[(m_{param}[chan] >> 8) & 0x7f]')
# Avoid applying late-register writes to samples that precede them.
for fn in ['decay_w','attack_w','sample_pitch_w','glo_pan_w','sample_start_w','sample_end_w','sample_address_h_w','sample_address_l_w','cho_var_w','rev_dry_w','state_r']:
    start=code.index('swx00_sound_device::'+fn+'(')
    pos=code.index('{',start)+1
    code=code[:pos]+'\n\tm_stream->update();'+code[pos:]
# Trace both SWX00 chips at the actual audio clock, independent of the display refresh.
code=code.replace('static sound_stream *ap_stream[2];','''static sound_stream *ap_stream[2];
static uint64_t ap_clock[2];
static void ap_record(int chip,int ch,int slot,unsigned data) {
 static FILE *f = getenv("AP_TRACE") ? fopen(getenv("AP_TRACE"),"wb") : nullptr;
 if(f) fprintf(f,"%llu,%d,%d,%02x,%04x\\n",(unsigned long long)ap_clock[chip],chip,ch,slot,data);
}''')
for slot,name in [(5,'sample_start'),(19,'glo_pan'),(20,'attack'),(21,'decay'),(22,'rev_dry'),(23,'cho_var'),(24,'sample_address_h'),(25,'sample_address_l'),(26,'sample_pitch'),(27,'sample_end')]:
    start=code.index('swx00_sound_device::'+name+'_w(')
    pos=code.index(';',code.index('m_stream->update();',start)+len('m_stream->update();'))+1
    if name=='sample_pitch':pos=code.index(';',pos)+1
    expr='m_'+name+'[chan]'
    if slot==24:expr='m_sample_address[chan]>>16'
    if slot==25:expr='m_sample_address[chan]&65535'
    code=code[:pos]+f'\n\tap_record(m_stream==ap_stream[1],chan,{slot},{expr});'+code[pos:]
code=code.replace('m_sample_pos[chan] = -m_sample_start[chan] << 15;', 'ap_record(m_stream==ap_stream[1],chan,0,1);\n\t\t\tm_sample_pos[chan] = -(int(m_sample_start[chan]) << 15);')
code=code.replace('ap_live_sample(m_stream==ap_stream[1], dry_l, dry_r);','''++ap_clock[m_stream==ap_stream[1]];
        static const bool save_pcm = getenv("AP_PCM") != nullptr; if(save_pcm) {
            static FILE *f[2]={fopen("first.pcm","wb"),fopen("second.pcm","wb")};
            int pair[2]={dry_l,dry_r};fwrite(pair,4,2,f[m_stream==ap_stream[1]]);
        }
        ap_live_sample(m_stream==ap_stream[1], dry_l, dry_r);''')
(out/'ap_swx00.cpp').write_text(code)
flags=['-std=c++20','-O2','-DNDEBUG','-DCRLF=3','-DLSB_FIRST','-DFLAC__NO_DLL','-DPUGIXML_HEADER_ONLY','-DASMJIT_STATIC','-DWIN32']
flags+=['-I'+str(mame/i) for i in 'src/osd src/emu src/devices src/mame src/lib src/lib/util 3rdparty 3rdparty/asmjit 3rdparty/expat/lib 3rdparty/flac/include build/generated/emu build/generated/emu/layout src/devices/sound'.split()]
subprocess.run(['g++',*flags,'-c','ap_swx00.cpp','-o','ap_swx00.o'],cwd=out,check=True)
driver=(src.parents[1]/'upstream/tools/plg/ap_probe.cpp').read_text()
driver=driver.replace('std::vector<u8> m_input;', 'std::vector<u8> m_input; std::vector<uint64_t> due;')
driver=driver.replace('m_live = ap_live_open();','''if (const char* schedule=getenv("AP_SCHEDULE")) {
            FILE *f=fopen(schedule,"rb");
            if(!f) throw emu_fatalerror("No AP schedule");
            unsigned long long frame; unsigned byte;
            m_input.clear(); m_pause_ms.clear(); m_midi_port=true;
            while(fscanf(f,"%llu %u",&frame,&byte)==2) {
                if(byte>255 || (!due.empty()&&frame<due.back())) throw emu_fatalerror("Invalid AP schedule");
                due.push_back(frame);m_input.push_back(byte);m_pause_ms.push_back(0);
            }
            fclose(f);
        }
        m_live = ap_live_open();''')
driver=driver.replace('const int level = m_bit == 0', '''if (!due.empty() && !m_bit) {
            const auto now=machine().time();
            const auto at=attotime::from_ticks(due[m_byte],44100);
            if(now<at){m_uart->adjust(at-now,0,attotime::from_hz(31250));return;}
        }
        const int level = m_bit == 0''')
(out/'ap_probe.cpp').write_text(driver)
subprocess.run(['g++',*flags,'-c','ap_probe.cpp','-o','ap_probe.o'],cwd=out,check=True)


rsp=(src/'link.rsp').read_text().splitlines()
rsp[4]='"ap_probe.o"';rsp[2]='"ap-live.exe"';rsp[3]='"ap_swx00.o"'
(out/'link.rsp').write_text('\n'.join(rsp))
subprocess.run(['g++','@link.rsp'],cwd=out,check=True)



